import { it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

it('shares daily and rolling reads, advances by id and invalidates stale estimates', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-cache-'));
  vi.stubEnv('DATA_DIR',dir);
  vi.useFakeTimers({toFake:['Date']});
  const now=new Date(2026,11,21,12).getTime();
  vi.setSystemTime(now);
  const api=await import('@/lib/db/index.js');
  const db=await (await import('@/lib/db/driver.js')).getAdapter();
  const model='gpt-image-2.6-sunburst';
  const save=(hours,key)=>api.saveRequestUsage({provider:'codex',model,connectionId:'a',apiKey:key,
    timestamp:new Date(now-hours*3600000).toISOString(),tokens:{prompt_tokens:1000,completion_tokens:100}});
  const sum=async period=>(await api.getChartData(period)).reduce((s,b)=>s+b.cost,0);
  const all=db.all.bind(db);
  let reads=0;
  try {
    await save(1,'key-a'); await save(23,'key-b'); await save(100,'key-b');
    vi.spyOn(db,'all').mockImplementation((sql,args)=>{
      const rows=all(sql,args);
      if (/FROM usageHistory/i.test(sql) && !/LIMIT 100|timestamp <=/i.test(sql)) reads+=rows.length;
      return rows;
    });
    const first=await api.getUsageStats('all');
    expect(first.totalCost).toBeCloseTo(.024,9);
    expect(reads).toBeGreaterThan(0);
    reads=0;
    expect(await sum('7d')).toBeCloseTo(.024,9);
    expect((await api.getUsageStats('all')).byApiKey).toEqual(first.byApiKey);
    expect(reads).toBe(0);
    await save(70,'key-c');
    expect(await sum('all')).toBeCloseTo(.032,9);
    expect(reads).toBe(1);
    const recent=await api.getUsageStats('24h');
    expect(Object.keys(recent.byApiKey)).toHaveLength(2);
    reads=0;
    expect(await sum('24h')).toBeCloseTo(.016,9);
    expect(await sum('today')).toBeCloseTo(.008,9);
    expect(reads).toBe(0);
    vi.setSystemTime(now+13*3600000);
    expect((await api.getUsageStats('today')).totalCost).toBe(0);
    expect(await sum('24h')).toBeCloseTo(.008,9);
    expect(reads).toBe(0);
    await save(0,'key-d');
    await save(120,'key-e');
    expect(await sum('all')).toBeCloseTo(.048,9);
    expect(reads).toBe(2);
    db.run('DELETE FROM usageHistory WHERE apiKey IN (?,?)',['key-d','key-e']);
    expect(await sum('7d')).toBeCloseTo(.032,9);
    await api.updatePricing({codex:{[model]:{input:10,output:30,imageInput:12}}});
    expect(await sum('7d')).toBeCloseTo(.052,9);
    await api.resetPricing('codex',model);
    expect(await sum('7d')).toBeCloseTo(.032,9);
    db.run('INSERT OR REPLACE INTO kv(scope,key,value) VALUES(?,?,?)',['pricingAuto','codex',JSON.stringify({[model]:{input:7,output:30,imageInput:8}})]);
    expect(await sum('7d')).toBeCloseTo(.04,9);
    db.run('DELETE FROM kv WHERE scope=?',['pricingAuto']);
    expect(await sum('7d')).toBeCloseTo(.032,9);
    const {CATALOG_FILE,invalidateCatalog}=await import('open-sse/providers/catalogOverride.js');
    fs.writeFileSync(CATALOG_FILE,JSON.stringify({prices:{['codex:'+model]:{input:9,output:30,imageInput:12}}}));
    invalidateCatalog();
    expect(await sum('7d')).toBeCloseTo(.048,9);
    db.run('UPDATE usageHistory SET tokens=? WHERE apiKey=?',[JSON.stringify({prompt_tokens:2000,completion_tokens:100}),'key-c']);
    expect(await sum('7d')).toBeCloseTo(.057,9);
    db.run('DELETE FROM usageHistory WHERE apiKey=?',['key-c']);
    expect(await sum('7d')).toBeCloseTo(.036,9);
    const stats=await api.getUsageStats('7d');
    for (const key of ['byProvider','byAccount','byApiKey','byEndpoint','byModel'])
      expect(Object.values(stats[key]).reduce((n,r)=>n+r.cost,0)).toBeCloseTo(.036,9);
    const last=db.get('SELECT * FROM usageHistory ORDER BY id DESC LIMIT 1');
    last.tokens=JSON.stringify({prompt_tokens:2000,completion_tokens:100});
    db.run(`INSERT OR REPLACE INTO usageHistory VALUES (${Object.keys(last).map(()=>'?')})`,Object.values(last));
    expect(await sum('7d')).toBeCloseTo(.045,9);
    await save(-15,'future');
    for (const period of ['today','24h']) {
      const expected=period==='today'?0:.012;
      expect((await api.getUsageStats(period)).totalCost).toBeCloseTo(expected,9);
      expect(await sum(period)).toBeCloseTo(expected,9);
    }
    const {usageWindow}=await import('@/lib/db/repos/usageEstimateCache.js');
    const tiny=usageWindow(db,new Date(),()=>'',()=>null,1);
    expect([...tiny.recent]).toHaveLength(3);
    expect(globalThis[Symbol.for('9router.usageCache')].has(db)).toBe(false);
    db.run(`WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<1025)
      INSERT INTO usageHistory(timestamp,provider,model,promptTokens,cost)
      SELECT ?, 'test', 'sample', 1, .01 FROM ids`,[new Date().toISOString()]);
    expect(await sum('today')).toBeCloseTo(10.25,9);
    expect((await api.getUsageStats('today')).totalRequests).toBe(1025);
  } finally {
    vi.restoreAllMocks(); vi.useRealTimers(); db.close(); vi.unstubAllEnvs(); fs.rmSync(dir,{recursive:true,force:true});
  }
});
