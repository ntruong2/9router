import { expect, it, vi } from 'vitest';
import { selectConnectionsNeedingRefresh } from '@/sse/services/backgroundTokenRefresh.js';
import { recordLatency, slowAccounts } from '@/shared/services/streamLatency.js';
import { headerTimeout, FETCH_CONNECT_TIMEOUT_MS } from '../../open-sse/config/runtimeConfig.js';
import BaseExecutor from '../../open-sse/executors/base.js';
import { proxyAwareFetch } from '../../open-sse/utils/proxyFetch.js';
vi.mock('../../open-sse/utils/proxyFetch.js',()=>({proxyAwareFetch:Object.assign(vi.fn(),{prepareDirect:vi.fn()})}));
import { selectQuotaAccount } from '@/shared/services/smartQuotaDecision.js';

const now = Date.now();
it('keeps windows separate and counts concurrent depletion only with usable history',async()=>{
  const {buildPoolOverview}=await import('@/shared/services/poolOverview.js');
  const a=account('a',20,120);
  a.smartQuotaHistory=[{...account('a',40,120).smartQuotaSnapshot,fetchedAt:at(-11)},a.smartQuotaSnapshot];
  const [pool]=buildPoolOverview([a,{...a,id:'b'},{provider:'codex',id:'c'}, {...a,isActive:false}],now);
  expect(pool).toMatchObject({enabled:3,measured:2,emptySoon:2,forecastMinutes:9});
  expect(pool.windows.map(w=>w.remaining)).toEqual([20,95]);
  a.smartQuotaSnapshot.quotas.push({key:'spark_session',remainingPercentage:0,resetAt:at(90)});
  expect(buildPoolOverview([a],now)[0].forecastMinutes).toBe(9);
  a.smartQuotaSnapshot.quotas.at(-1).resetAt=at(0);
  expect(buildPoolOverview([a],now)[0].windows.map(w=>w.key)).toEqual(['session','weekly']);
  expect(buildPoolOverview([account('d',50,10)],now)[0]).toMatchObject({resetSoon:1,forecastMinutes:null});
});
const at = minutes => new Date(now + minutes * 60000).toISOString();
it('refreshes nearest expiry first',()=>{
  const rows=[15,1].map(m=>({provider:'codex',authType:'oauth',refreshToken:'fake',expiresAt:at(m)}));
  expect(selectConnectionsNeedingRefresh(rows,now)[0]).toBe(rows[1]);
});
it('requires sustained slowness and ages samples out',()=>{
  const sample=()=>recordLatency('codex','test','a',12000,now);
  sample();
  expect(slowAccounts(now).size).toBe(0);
  sample(); sample();
  expect(slowAccounts(now).has('a')).toBe(true);
  expect(slowAccounts(now+900000).size).toBe(0);
});
it('extends large and reasoning header budgets unless explicitly set',()=>{
  expect(headerTimeout(0,{},2000000)).toBeGreaterThan(FETCH_CONNECT_TIMEOUT_MS);
  expect(headerTimeout(0,{reasoning:{effort:'high'}},20)).toBeGreaterThan(FETCH_CONNECT_TIMEOUT_MS);
  expect(headerTimeout(123,{},2000000)).toBe(123);
});
it('prepares dispatcher, skips dead host and never retries an accepted stream',async()=>{
  const worker=new BaseExecutor('test',{baseUrls:['https://a.invalid','https://b.invalid'],retry:{502:{attempts:1,delayMs:1}}});
  proxyAwareFetch.mockRejectedValueOnce(Object.assign(new Error('dns'),{code:'ENOTFOUND'})).mockResolvedValueOnce(new Response('data: first'));
  const {response}=await worker.execute({model:'test',body:{},credentials:{},stream:true});
  expect(await response.text()).toBe('data: first');
  expect(proxyAwareFetch.mock.calls.map(c=>c[0])).toEqual(worker.getBaseUrls());
  expect(proxyAwareFetch.prepareDirect).toHaveBeenCalledBefore(proxyAwareFetch);
});
function account(id, remaining, minutes, weekly = 95) {
  return {id,provider:'codex',smartQuotaSnapshot:{fetchedAt:at(-1),quotas:[
    {key:'session',remainingPercentage:remaining,resetAt:at(minutes)},
    {key:'weekly',remainingPercentage:weekly,resetAt:at(5000)},
  ]}};
}
it('uses a near reset only with fresh headroom across both buckets', () => {
  const normal = account('normal',90,240);
  const near = account('near',60,15);
  const pick = (candidate, enabled=true) => selectQuotaAccount([normal,candidate],'codex','gpt-test',{smartQuotaUse:enabled},now).selected.id;
  expect(pick(near)).toBe('near');
  expect(pick(near,false)).toBe('normal');
  expect(pick(account('low',60,15,5))).toBe('normal');
  expect(pick(account('old',60,0))).toBe('normal');
  expect(pick(account('other',60,31))).toBe('normal');
  near.smartQuotaSnapshot.quotas.pop();
  expect(pick(near)).toBe('normal');
});
