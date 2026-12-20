import {expect,it} from 'vitest';
import {currentTotals} from '@/app/(dashboard)/dashboard/usage/components/ProviderLimits/routingPatch.js';
it('updates totals for changed rows without losing accounts outside the page',()=>{
  const fetchedAt=new Date().toISOString();
  const row={id:'x',smartQuotaSnapshot:{fetchedAt,quotas:[{remainingPercentage:55}]}};
  expect(currentTotals({available:12,empty:3},[row],{x:{fetchedAt,quotas:[{remainingPercentage:0}]}})).toMatchObject({available:11,empty:4});
});
import {routingPatch} from '@/app/(dashboard)/dashboard/usage/components/ProviderLimits/routingPatch.js';

it('saves only changes for the selected provider, keeping local controls and implicit defaults local',()=>{
  const old={sessionPin:'opencode',sessionMaxConcurrent:undefined,imageMaxConcurrent:3,smartQuotaUse:true};
  expect(routingPatch('codex',old,{...old,sessionPin:true,autoRefresh:false,quotaSortMode:'load'})).toEqual({sessionPin:{codex:true}});
  expect(routingPatch('all',old,{...old,sessionPin:false,smartQuotaUse:false})).toEqual({smartQuotaUse:false});
  expect(routingPatch('codex',old,{...old,imageMaxConcurrent:null,sessionMaxConcurrent:2})).toEqual({imageMaxConcurrent:{codex:null},sessionMaxConcurrent:{codex:2}});
});
