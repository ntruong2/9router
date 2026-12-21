import {it,expect,vi} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {repair} from '../../scripts/repair-usage-costs.mjs';

it('counts legacy zeroes alongside paid and explicitly unknown rows without flagging free usage',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mixed-price-'));
  vi.stubEnv('DATA_DIR',dir);
  const db=await import('@/lib/db/index.js');
  const {getAdapter}=await import('@/lib/db/driver.js');
  const adapter=await getAdapter();
  try {
    const fixture={provider:'codex',model:'gpt-6.3-astra(low)',connectionId:'sample',apiKey:'sample-key',endpoint:'/v1/responses',tokens:{prompt_tokens:1000,completion_tokens:10}};
    const time=Date.now()-5000;
    for(const offset of [0,1000,-3*86400000]) await db.saveRequestUsage({...fixture,timestamp:new Date(time+offset).toISOString()});
    const image={...fixture,model:'gpt-image-2.6-sunburst'};
    await db.saveRequestUsage({...image,timestamp:new Date(time).toISOString()});
    await db.saveRequestUsage({...image,timestamp:new Date(time+1000).toISOString()});
    await db.saveRequestUsage({...image,timestamp:new Date(time+2000).toISOString()});
    adapter.run("UPDATE usageHistory SET meta=? WHERE model=? AND timestamp=?",[JSON.stringify({parts:{unknownPrices:1}}),image.model,new Date(time+2000).toISOString()]);
    await db.saveRequestUsage({...fixture,provider:'opencode',model:'mimo-v2.6-flash-free'});
    adapter.run('UPDATE usageHistory SET cost=0,meta=NULL WHERE timestamp<=? OR provider=?',[new Date(time).toISOString(),'opencode']);
    for(const row of adapter.all('SELECT * FROM usageDaily')) {
      const day=JSON.parse(row.data);
      for(const key of ['byModel','byApiKey','byEndpoint','byProvider','byAccount']) for(const counter of Object.values(day[key])) {
        if(counter.unknownPrices) counter.unknownPrices--;
        if(counter.missingTokenDetails) counter.missingTokenDetails-=2;
        if(counter.cost) {
          counter.cost=Math.max(0,counter.cost-.0084);
          counter.inputCost=Math.max(0,counter.inputCost-.008);
          counter.outputCost=Math.max(0,counter.outputCost-.0004);
        }
      }
      day.cost=Math.max(0,day.cost-.0084);
      adapter.run('UPDATE usageDaily SET data=? WHERE dateKey=?',[JSON.stringify(day),row.dateKey]);
    }
    for(const [period,count] of [['24h',1],['7d',2],['all',2]]) {
      const stats=await db.getUsageStats(period);
      expect(stats.byModel[fixture.model+' (codex)'].unknownPrices).toBe(count);
      const imageRow=stats.byModel[image.model+' (codex)'];
      expect(imageRow.unknownPrices).toBeFalsy();
      expect(imageRow.missingTokenDetails).toBeFalsy();
      expect(imageRow.estimatedRequests).toBe(3);
      expect(imageRow.cost).toBeCloseTo(.0159,8);
      expect(stats.byModel['mimo-v2.6-flash-free (opencode)'].unknownPrices).toBeFalsy();
      expect(stats.byProvider.codex.unknownPrices).toBe(count);
      expect(stats.totalCost).toBeCloseTo(.0084+.0159,8);
      expect((await db.getChartData(period)).reduce((n,b)=>n+b.cost,0)).toBeCloseTo(stats.totalCost,8);
    }
    const file=path.join(dir,'db','data.sqlite');
    expect(repair(file)).toMatchObject({rows:2,apply:false});
    expect(repair(file,true).delta).toBeCloseTo(.0168,8);
    expect(repair(file).rows).toBe(0);
    for(const [period,count] of [['24h',2],['7d',3]]) {
      const stats=await db.getUsageStats(period);
      expect(stats.byModel[fixture.model+' (codex)'].unknownPrices).toBeFalsy();
      expect(stats.byProvider.codex.unknownPrices).toBeFalsy();
      expect(stats.totalCost).toBeCloseTo(count*.0084+.0159,8);
      for(const dimension of ['byAccount','byModel','byProvider','byApiKey','byEndpoint']) {
        expect(Object.values(stats[dimension]).reduce((n,x)=>n+x.cost,0)).toBeCloseTo(stats.totalCost,8);
      }
    }
  } finally {adapter.close();vi.unstubAllEnvs();fs.rmSync(dir,{recursive:true,force:true});}
});
