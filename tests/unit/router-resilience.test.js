import { it, expect } from 'vitest';
import { adaptiveLimit, observeAttempt, reliability, chooseShared, quotaEstimates } from '@/shared/services/routerHealth.js';

const now = Date.now();
it('counts only priced cache reads toward estimated savings',async()=>{
  const {cacheSavings,readDiscount}=await import('@/shared/services/cacheSavings.js');
  const tokens={cached_tokens:500000};
  const discount=readDiscount(tokens,{input:2,cached:0.5});
  expect(discount).toBe(0.75);
  expect(readDiscount(tokens,{input:2})).toBeNull();
  expect(cacheSavings([{tokens,meta:{discount}},{tokens,meta:{}}])).toEqual({cached:1000000,priced:500000,usd:0.75});
});
const at = minutes => new Date(now + minutes * 60000).toISOString();
const snapshot = (minutes,remainingPercentage) => ({fetchedAt:at(minutes),quotas:['session','weekly'].map(key=>({key,remainingPercentage,resetAt:at(90)}))});
const a = {id:'a',provider:'codex',smartQuotaSnapshot:snapshot(0,40)};
const b = {...a,id:'b'};
it('avoids near depletion with fresh model-matched alternatives in priority order',async()=>{
  const {preferRunway}=await import('@/shared/services/routerHealth.js');
  const risk={...a,quotaEst:{session:now+3600000}};
  const pick=(alt,base=risk)=>preferRunway(base,[base,alt],'test',now);
  expect(pick(b)).toBe(b);
  const second={...b,priority:2};
  expect(preferRunway(risk,[risk,{...b,id:'third',priority:3},second],'test',now)).toBe(second);
  expect(pick({...b,smartQuotaSnapshot:snapshot(-11,80)})).toBe(risk);
  expect(pick({...b,smartQuotaSnapshot:snapshot(0,5)})).toBe(risk);
  expect(pick({...b,quotaEst:risk.quotaEst})).toBe(risk);
  expect(pick(b,{...a,quotaEst:{spark_session:now+10000}}).id).toBe('a');
  expect(pick(b,{...a,quotaEst:{session:now+3600001}}).id).toBe('a');
});
it('keeps models separate, ignores cancellations, halves and recovers only within the configured cap',()=>{
  const record = status=>observeAttempt('codex','test','overload',{status,ms:900},now);
  record(499); record(429); record(503);
  expect(reliability({...a,id:'overload'},'test',now)).toBeNull();
  record(429);
  expect(reliability({...a,id:'overload'},'test',now)).toBeLessThan(60);
  expect(reliability({...a,id:'overload'},'other',now)).toBeNull();
  expect(adaptiveLimit('overload',6,now)).toBe(3);
  expect(adaptiveLimit('overload',6,now+61000)).toBe(4);
  expect(adaptiveLimit('overload',6,now+181000)).toBe(6);
  expect(adaptiveLimit('overload',Infinity,now)).toBe(Infinity);
});
it('consolidates only known healthy accounts with matching quotas and room for a second pin',()=>{
  const pick=(candidate,count=1)=>chooseShared([candidate,b],b,new Map([['a',count]]),'test','test',now);
  expect(pick(a)).toBe(b);
  for (let i=0;i<3;i++) observeAttempt('codex','test','a',{status:200,ms:900},now);
  expect(pick(a)).toBe(a);
  const near=snapshot(0,40);
  near.quotas[0].resetAt=at(10);
  expect(pick({...a,smartQuotaSnapshot:near})).toBe(b);
  expect(pick(a,2)).toBe(b);
  expect(pick({...a,priority:2})).toBe(b);
  expect(pick({...a,smartQuotaSnapshot:snapshot(0,5)})).toBe(b);
  const quotaEst=quotaEstimates([snapshot(-10,60),snapshot(0,40)],now);
  expect(quotaEst.session).toBe(Date.parse(at(20)));
  expect(pick({...a,quotaEst})).toBe(b);
  expect(quotaEstimates([snapshot(-10,60),snapshot(0,100)],now)).toEqual({});
});
