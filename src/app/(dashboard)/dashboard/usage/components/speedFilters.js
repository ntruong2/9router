const windowLabels = new Map([
  ['gemini_session','Gemini (5h)'], ['gemini_weekly','Gemini (Weekly)'],
  ['claude_gpt_session','Claude & GPT (5h)'], ['claude_gpt_weekly','Claude & GPT (Weekly)'],
  ['session','Session'], ['weekly','Weekly'],
]);
export const windowLabel = key => windowLabels.get(key) ?? key;

export function groupPools(pools) {
  const visible = [], missing = [];
  for (const pool of pools) {
    const alert = pool.emptySoon > 0 || pool.slow > 0;
    if (!alert && !pool.measured) {
      missing.push(pool);
      continue;
    }
    // Keep a low window visible even when the summary only fits two.
    const windows = [...pool.windows].sort((a,b)=>a.remaining-b.remaining);
    const rank = alert ? 0 : windows[0]?.remaining < 20 ? 1 : 2;
    visible.push({...pool,windows,rank});
  }
  const bySize = (a,b)=>b.enabled-a.enabled || a.provider.localeCompare(b.provider);
  visible.sort((a,b)=>a.rank-b.rank || bySize(a,b));
  return {visible,missing:missing.sort(bySize)};
}

const PAGE_SIZE = 10;
// Codex history returns 50 detailed events/samples per request, but all hourly totals.
const BATCH_SIZE = 50;
export const historyBatch = page => Math.floor(page * PAGE_SIZE / BATCH_SIZE);

export function historyPage(data, view, page) {
  const hourly = view === 'hours';
  const source = hourly ? data.hours : data.rows;
  const offset = page * PAGE_SIZE - (hourly ? 0 : historyBatch(page) * BATCH_SIZE);
  const end = offset + PAGE_SIZE;
  return {rows:source.slice(offset,end), more:end < source.length || (!hourly && !!data.more)};
}

export function sortModels(rows, key) {
  const direction = key === 'p50TtftMs' ? 1 : -1;
  return [...rows].sort((a,b)=>{
    const left = Number.isFinite(a[key]);
    const right = Number.isFinite(b[key]);
    if (!left || !right) return Number(right) - Number(left);
    return direction * (a[key] - b[key]);
  });
}

export function filterAccounts(data, query, slowOnly) {
  const term = query.trim().toLowerCase();
  const matches = row => [row.name,row.account,row.email].some(value=>value?.toLowerCase().includes(term));
  const accounts = (data?.byAccount ?? []).filter(row=>matches(row) &&
    (!slowOnly || row.rating === 'slow' || row.slowModels?.length));
  const ids = new Set(accounts.map(row=>row.connectionId));
  const health = (data?.health ?? []).filter(row=>slowOnly ? ids.has(row.connectionId) : matches(row));
  return {accounts,health};
}

export function filterSessions(rows, key) {
  return key === 'all' ? rows : rows.filter(pin=>pin[key]>0);
}
