import {it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {repair} from '../../scripts/repair-usage-costs.mjs';

it('previews, backs up, updates each dimension once and preserves unrelated history',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'price-repair-'));
  const file=path.join(dir,'fixture.sqlite');
  const db=new DatabaseSync(file);
  try {
    db.exec(`CREATE TABLE kv(scope,key,value); CREATE TABLE usageDaily(dateKey,data);
      CREATE TABLE usageHistory(id INTEGER PRIMARY KEY, timestamp,provider,model,connectionId,apiKey,endpoint,cost,tokens,meta,status);`);
    const model='gpt-6.3-astra(fast-low)',key=model+'|codex';
    const counter={cost:3,requests:2};
    const day={...counter,byProvider:{codex:counter},byAccount:{abc:counter},byModel:{[key]:counter},byApiKey:{['local-no-key|'+key]:counter},byEndpoint:{['Unknown|'+key]:counter}};
    db.prepare('INSERT INTO usageDaily VALUES(?,?)').run('2026-12-18',JSON.stringify(day));
    db.prepare('INSERT INTO usageHistory VALUES(1,?,?,?,?,?,?,?,?,?,?)').run('2026-12-18T12:00:00','codex',model,'abc',null,null,0,'{"prompt_tokens":100000,"cached_tokens":50000}','{"totalMs":100}','ok');
    expect(repair(file).delta).toBeCloseTo(0.84);
    const prices={'openai/gpt-6.3-astra':{input:9,cached:0.5,output:45}};
    db.prepare("INSERT INTO kv VALUES('pricingAuto','openrouter',?)").run(JSON.stringify(prices));
    expect(repair(file).delta).toBeCloseTo(0.95);
    expect(db.prepare('SELECT cost FROM usageHistory').get().cost).toBe(0);
    const result=repair(file,true);
    const backup=new DatabaseSync(result.backup,{readOnly:true});
    try {expect(backup.prepare('SELECT cost FROM usageHistory').get().cost).toBe(0);} finally {backup.close();}
    const saved=JSON.parse(db.prepare('SELECT data FROM usageDaily').get().data);
    for(const field of Object.keys(day).filter(k=>k.startsWith('by'))) expect(Object.values(saved[field])[0]).toMatchObject({cost:3.95,requests:2});
    expect(saved.cost).toBe(3.95);
    expect(repair(file,true).delta).toBe(0);
  } finally {db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
