import { expect, it } from 'vitest';
import { selectQuotaAccount } from '@/shared/services/smartQuotaDecision.js';

const now = Date.now();
const at = minutes => new Date(now + minutes * 60000).toISOString();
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
});
