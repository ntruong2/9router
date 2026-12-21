import {it,expect,vi} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {buildUsageGroups} from '@/shared/utils/usageGrouping';

it('keeps exact costs and unknown/free distinctions through live and daily rollups',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-costs-'));
  vi.stubEnv('DATA_DIR',dir);
  vi.resetModules();
  const db=await import('@/lib/db/index.js');
  const {getAdapter}=await import('@/lib/db/driver.js');
  try {
    await db.initDb();
    const tokens={prompt_tokens:100000,cached_tokens:80000,completion_tokens:1000,reasoning_tokens:200};
    for(const [provider,model] of [['codex','gpt-6.3-astra(fast-low)'],['codex','gpt-image-2.6-sunburst'],['opencode','mimo-v2.6-flash-free']]) {
      await db.saveRequestUsage({provider,model,tokens,connectionId:'demo',endpoint:'/v1/chat'});
    }
    const model='gpt-6.3-astra';
    for(const [i,name,tier] of [[1,model,'priority'],[2,model+'(fast)','priority'],[3,model+'(fast)',undefined],[4,model,undefined],[5,model+'(low)','priority']]) {
      await db.saveRequestUsage({provider:'codex',model:name,timestamp:new Date(Date.now()-i*1000).toISOString(),tokens:{...tokens,service_tier:tier}});
    }
    for(const period of ['24h','7d']) {
      const stats=await db.getUsageStats(period);
      expect(stats.totalCost).toBeCloseTo(.464*5+.232+.23,9);
      expect(stats.byModel[model+'(fast) (codex)']).toMatchObject({requests:3,promptTokens:300000,cachedTokens:240000,completionTokens:3000});
      expect(stats.byModel[model+'(fast) (codex)'].cost).toBeCloseTo(.464*3,9);
      expect(stats.byModel[model+' (codex)'].requests).toBe(1);
      expect(stats.byModel[model+'(fast-low) (codex)'].requests).toBe(2);
      const groups=buildUsageGroups(stats.byModel,{},'cost','desc','rawModel');
      expect(groups[0].summary).toMatchObject({inputCost:.96,cachedCost:.192,outputCost:.24});
      expect(groups.find(g=>g.groupKey.includes('image')).summary).toMatchObject({estimatedRequests:1,cost:.23});
      expect(groups.find(g=>g.groupKey.includes('free')).summary.unknownPrices).toBeFalsy();
    }
  } finally {
    (await getAdapter()).close();vi.unstubAllEnvs();fs.rmSync(dir,{recursive:true,force:true});
  }
});
