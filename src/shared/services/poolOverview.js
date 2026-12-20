import { forecastQuota, getConnectionQuotaHealth, getQuotaRemainingPercentage, resetPriority } from './smartQuota.js';
import { slowAccounts } from './streamLatency.js';

export function buildPoolOverview(connections, now = Date.now()) {
  const pools = new Map();
  const slow = slowAccounts(now);
  for (const connection of connections) {
    if (connection.isActive === false) continue;
    const {provider, smartQuotaSnapshot: snapshot, smartQuotaHistory: history} = connection;
    if (!pools.has(provider)) pools.set(provider, {
      provider, enabled:0, measured:0, slow:0, resetSoon:0, emptySoon:0,
      forecastMinutes:null, windows:new Map(),
    });
    const pool = pools.get(provider);
    pool.enabled++;
    if (slow.has(connection.id)) pool.slow++;
    const rows = (Array.isArray(snapshot?.quotas) ? snapshot.quotas : []).filter(row => {
      if (!row?.key) return false;
      const health = getConnectionQuotaHealth({...connection,smartQuotaSnapshot:{...snapshot,quotas:[row]}},now);
      return health.eligible || health.reason === 'depleted';
    });
    if (!rows.length) continue;
    pool.measured++;
    const groups = new Map();
    for (const row of rows) {
      const family = row.key.replace(/(?:session|weekly)(?: \([57][hd]\))?$/, '');
      if (!groups.has(family)) groups.set(family,[]);
      groups.get(family).push(row);
      const value = getQuotaRemainingPercentage(row);
      if (value == null || !row.key) continue;
      const bucket = pool.windows.get(row.key) || {key:row.key,count:0,total:0};
      bucket.total += value;
      bucket.count++;
      pool.windows.set(row.key,bucket);
    }
    if ([...groups.values()].some(group=>resetPriority(group,now)>0)) pool.resetSoon++;
    if (!Array.isArray(history) || history.at(-1)?.fetchedAt !== snapshot.fetchedAt) continue;
    const estimate = forecastQuota([...history.slice(0,-1),{...snapshot,quotas:rows}],null,now,provider);
    if (!estimate) continue;
    const minutes = estimate.hoursUntilEmpty * 60;
    if (minutes <= 60) pool.emptySoon++;
    pool.forecastMinutes = Math.min(pool.forecastMinutes ?? Infinity, Math.ceil(minutes));
  }
  return Array.from(pools.values(), pool => ({...pool,
    windows:Array.from(pool.windows.values(), ({key,count,total}) => ({key,count,remaining:total/count})),
  }));
}
