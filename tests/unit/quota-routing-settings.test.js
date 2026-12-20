import {expect,it} from 'vitest';
import {routingPatch} from '@/app/(dashboard)/dashboard/usage/components/ProviderLimits/routingPatch.js';

it('saves only changes for the selected provider, keeping local controls and implicit defaults local',()=>{
  const old={sessionPin:'opencode',sessionMaxConcurrent:undefined,imageMaxConcurrent:3,smartQuotaUse:true};
  expect(routingPatch('codex',old,{...old,sessionPin:true,autoRefresh:false,quotaSortMode:'load'})).toEqual({sessionPin:{codex:true}});
  expect(routingPatch('all',old,{...old,sessionPin:false,smartQuotaUse:false})).toEqual({smartQuotaUse:false});
  expect(routingPatch('codex',old,{...old,imageMaxConcurrent:null,sessionMaxConcurrent:2})).toEqual({imageMaxConcurrent:{codex:null},sessionMaxConcurrent:{codex:2}});
});
