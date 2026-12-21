import {it,expect,vi} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {buildUsageGroups,usageCostCells} from '@/shared/utils/usageGrouping';

it('estimates missing image splits once in every report without persisting or counting reasoning twice',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'image-estimate-'));
  vi.stubEnv('DATA_DIR',dir);
  const db=await import('@/lib/db/index.js');
  const adapter=await (await import('@/lib/db/driver.js')).getAdapter();
  try {
    const image={provider:'codex',model:'gpt-image-2.6-sunburst',connectionId:'test',endpoint:'/v1/images/generations'};
    await db.saveRequestUsage({...image,tokens:{prompt_tokens:103405,completion_tokens:12555,reasoning_tokens:354,total_tokens:115960}});
    const snapshot=()=>['usageHistory','usageDaily'].map(name=>adapter.all(`SELECT * FROM ${name}`));
    const before=snapshot();
    for(const period of ['today','24h','7d','all','today']) {
      const stats=await db.getUsageStats(period);
      expect(stats.totalCost).toBeCloseTo(.893675,9);
      for(const key of ['byProvider','byModel','byAccount','byEndpoint','byApiKey']) {
        const [row]=Object.values(stats[key]);
        expect(row.cost).toBeCloseTo(.893675,9);
        expect(row.estimatedRequests).toBe(1);
        expect(row.unknownPrices).toBeFalsy();
      }
      const [group]=buildUsageGroups(stats.byModel,{},'cost','desc','rawModel');
      expect(usageCostCells(group.summary).slice(0,4)).toEqual(['~$0.52','~$0.00','~$0.38','~$0.89']);
      expect((await db.getChartData(period)).reduce((n,x)=>n+x.cost,0)).toBeCloseTo(.893675,9);
    }
    expect(snapshot()).toEqual(before);
    await db.saveRequestUsage({...image,tokens:{prompt_tokens:100,image_input_tokens:50,completion_tokens:10}});
    await db.saveRequestUsage({...image,tokens:{prompt_tokens:99,image_input_tokens:101,completion_tokens:10}});
    const stats=await db.getUsageStats('7d');
    expect(stats.totalCost).toBeCloseTo(.893675+.00095,9);
    expect(stats.byProvider.codex).toMatchObject({estimatedRequests:1,unknownPrices:1,missingTokenDetails:1});
  } finally {adapter.close();vi.unstubAllEnvs();fs.rmSync(dir,{recursive:true,force:true});}
});
