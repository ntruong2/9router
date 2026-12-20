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
