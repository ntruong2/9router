import {it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {recalculate} from '@/lib/db/recalculate.js';

it('previews matching splits and zeroes, rejects stale plans, backs up and applies once',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-preview-'));
  const file=path.join(dir,'data.sqlite'),db=new DatabaseSync(file);
  try {
    db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE kv(scope,key,value); CREATE TABLE usageDaily(dateKey,data);
      CREATE TABLE usageHistory(id INTEGER PRIMARY KEY,timestamp,provider,model,connectionId,apiKey,endpoint,cost,tokens,meta,status,promptTokens,completionTokens)`);
    const model='gpt-6.3-astra(low)',key=model+'|codex',c={cost:1.0084,requests:3};
    const day={...c,byProvider:{codex:c},byModel:{[key]:c},byApiKey:{['local-no-key|'+key]:c},byEndpoint:{['Unknown|'+key]:c}};
    db.prepare('INSERT INTO usageDaily VALUES(?,?)').run('2026-12-18',JSON.stringify(day));
    for(const cost of [0,.0084,1]) db.prepare('INSERT INTO usageHistory VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?,?)').run('2026-12-18T12:00:00','codex',model,null,null,null,cost,'{"prompt_tokens":1000,"completion_tokens":10}','{"totalMs":17}','ok',1000,10);
    const plan=await recalculate(file,'all');
    expect(plan).toMatchObject({splits:1,adjustments:1,skipped:1,delta:.0084});
    expect(db.prepare('SELECT cost FROM usageHistory WHERE id=1').get().cost).toBe(0);
    await expect(recalculate(file,'all','stale')).rejects.toThrow('Preview changed');
    db.exec(`CREATE TRIGGER fail_day BEFORE UPDATE ON usageDaily BEGIN SELECT RAISE(ABORT,'forced rollback'); END;`);
    await expect(recalculate(file,'all',plan.preview)).rejects.toThrow('forced rollback');
    expect(db.prepare('SELECT count(*) AS n FROM usageHistory WHERE meta LIKE \'%parts%\'').get().n).toBe(0);
    expect(db.prepare('SELECT cost FROM usageHistory WHERE id=1').get().cost).toBe(0);
    db.exec('DROP TRIGGER fail_day');
    const result=await recalculate(file,'all',plan.preview);
    const backup=new DatabaseSync(path.join(dir,result.backup,'data.sqlite'),{readOnly:true});
    try{expect(backup.prepare('SELECT cost FROM usageHistory WHERE id=1').get().cost).toBe(0);}finally{backup.close();}
    const updated=JSON.parse(db.prepare('SELECT data FROM usageDaily').get().data);
    expect(updated.byModel[key].inputCost).toBeCloseTo(.016,9);
    expect(updated.byModel[key].cost).toBeCloseTo(1.0168,9);
    expect((await recalculate(file,'all'))).toMatchObject({splits:0,adjustments:0,delta:0});
    db.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<5001)
      INSERT INTO usageHistory SELECT NULL,timestamp,provider,model,connectionId,apiKey,endpoint,0,tokens,NULL,status,promptTokens,completionTokens FROM usageHistory,seq WHERE id=1`);
    const single=await recalculate(file,'all');
    expect(single).toMatchObject({adjustments:5000,more:true});
    const full=await recalculate(file,'all',null,{all:true});
    expect(full).toMatchObject({adjustments:5001,more:false,skipped:1});
    const backups=()=>fs.readdirSync(dir).filter(x=>x.startsWith('pre-cost-')).length;
    const before=backups(),events=[];
    await expect(recalculate(file,'all',single.preview,{all:true})).rejects.toThrow('Preview changed');
    const applied=await recalculate(file,'all',full.preview,{all:true,progress:e=>events.push(e)});
    expect(backups()).toBe(before+1);
    expect(events.map(e=>e.completed)).toEqual([5000,5001]);
    expect(applied.verified).toBe(true);
    expect(applied.delta).toBeCloseTo(.0084*5001,8);
    expect(JSON.parse(db.prepare('SELECT data FROM usageDaily').get().data).cost).toBeCloseTo(1.0168+applied.delta,8);
    expect((await recalculate(file,'all',null,{all:true})).adjustments).toBe(0);
    db.exec(`INSERT INTO usageHistory SELECT NULL,timestamp,provider,model,connectionId,apiKey,endpoint,0,tokens,NULL,status,promptTokens,completionTokens FROM usageHistory WHERE id>3;
      CREATE TRIGGER fail_last BEFORE UPDATE ON usageHistory WHEN OLD.id=10005 BEGIN SELECT RAISE(ABORT,'last batch failed'); END;`);
    const retry=await recalculate(file,'all',null,{all:true});
    await expect(recalculate(file,'all',retry.preview,{all:true})).rejects.toThrow('last batch failed');
    expect(await recalculate(file,'all',null,{all:true})).toMatchObject({adjustments:1,delta:.0084});
    expect(JSON.parse(db.prepare('SELECT data FROM usageDaily').get().data).cost).toBeCloseTo(1.0168+applied.delta+5000*.0084,8);
  }finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
