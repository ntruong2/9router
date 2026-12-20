import { getConnectionQuotaHealth, matchQuotaRows, resetPriority } from './smartQuota.js';

const history = new Map();
const windowMs = 15 * 60_000;
const key = (provider, model, id) => JSON.stringify([provider, model, id]);

export function recordLatency(provider, model, id, ms, now = Date.now()) {
  if (!id || !model || !Number.isFinite(ms) || ms <= 0) return;
  const k = key(provider, model, id);
  const samples = history.get(k) || [];
  samples.push({ now, ms });
  if (samples.length > 8) samples.shift();
  history.delete(k);
  history.set(k, samples);
  if (history.size > 4096) history.delete(history.keys().next().value);
}

function average(provider, model, id, now) {
  const samples = history.get(key(provider, model, id));
  if (!samples || samples.length < 3 || now - samples.at(-3).now >= windowMs) return null;
  const recent = [];
  for (const sample of samples) {
    if (now - sample.now < windowMs) recent.push(sample.ms);
  }
  recent.sort((a,b)=>a-b);
  return recent[Math.floor((recent.length-1)/2)];
}

export function slowAccounts(now = Date.now()) {
  const ids = new Set();
  for (const k of history.keys()) {
    const [provider,model,id] = JSON.parse(k);
    if (average(provider,model,id,now) >= 10000) ids.add(id);
  }
  return ids;
}

// Compare only peers of the winner chosen by the existing routing policy.
export function breakLatencyTie(selected, candidates, provider, model, requestedModel, active, now) {
  if (!selected || candidates.length < 2 || !history.size) return selected;
  let best = average(provider, requestedModel, selected.id, now);
  if (best == null) return selected;
  const quota = connection => {
    const rows = matchQuotaRows(connection.smartQuotaSnapshot, model, provider);
    const health = getConnectionQuotaHealth(rows.length ? {
      ...connection, smartQuotaSnapshot: { ...connection.smartQuotaSnapshot, quotas: rows },
    } : connection, now);
    return `${!!rows.length}:${health.eligible}:${health.stale}:${resetPriority(rows,now)}:${health.score}`;
  };
  let winner = selected, baseline;
  for (const other of candidates) {
    if (other === selected || (other.priority || 999) !== (selected.priority || 999) ||
        (active.get(other.id) || 0) !== (active.get(selected.id) || 0)) continue;
    const ms = average(provider, requestedModel, other.id, now);
    if (ms == null || ms >= best) continue;
    baseline ??= quota(selected);
    if (quota(other) !== baseline) continue;
    best = ms;
    winner = other;
  }
  return winner;
}
