import { getSnapshotRemainingPercentage } from '@/shared/services/smartQuota.js';

export function currentTotals(totals,connections,data) {
  if (totals.available==null || totals.empty==null) return totals;
  const counts={...totals};
  const now=Date.now();
  for (const c of connections) {
    const latest=data[c.id];
    if (!latest?.fetchedAt || Date.parse(latest.fetchedAt)<Date.parse(c.smartQuotaSnapshot?.fetchedAt)) continue;
    const before=getSnapshotRemainingPercentage(c.smartQuotaSnapshot,now);
    const after=getSnapshotRemainingPercentage(latest,now);
    counts.available+=Number(after>0)-Number(before>0);
    counts.empty+=Number(after===0)-Number(before===0);
  }
  return counts;
}

export function routingPatch(provider, before, after) {
  const patch = {};
  for (const key of ['sessionPin','groupSessions','adaptiveConcurrency','sessionMaxConcurrent','imageMaxConcurrent']) {
    if (provider !== 'all' && before[key] !== after[key]) patch[key] = {[provider]:after[key]};
  }
  for (const key of ['smartQuotaUse','smartQuotaForecast','smartQuotaAlerts','smartQuotaBackgroundRefresh','imageQueueTimeoutMs']) {
    if (before[key] !== after[key]) patch[key] = after[key];
  }
  return patch;
}
