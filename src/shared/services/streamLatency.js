import { getConnectionQuotaHealth, getQuotaRemainingPercentage, matchQuotaRows, resetPriority } from './smartQuota.js';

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
export function breakLatencyTie(selected, candidates, provider, model, requestedModel, active, now, smartNewSession=false) {
  if (!selected || candidates.length < 2 || !history.size) return selected;
  let best = average(provider, requestedModel, selected.id, now);
  if (best == null) return selected;
  const original = best;
  const quota = connection => {
    const rows = matchQuotaRows(connection.smartQuotaSnapshot, model, provider);
    const health = getConnectionQuotaHealth(rows.length ? {
      ...connection, smartQuotaSnapshot: { ...connection.smartQuotaSnapshot, quotas: rows },
    } : connection, now);
    const reset = resetPriority(rows,now);
    const safe = health.eligible && rows.length >= 2 && rows.every(row =>
      getQuotaRemainingPercentage(row) > 10 && Date.parse(row.resetAt) > now &&
      !(connection.quotaEst?.[row.key] <= now + 3600000));
    return {rows,reset,safe,signature:`${!!rows.length}:${health.eligible}:${health.stale}:${reset}:${health.score}`};
  };
  let winner = selected, baseline;
  for (const other of candidates) {
    if (other === selected || (active.get(other.id) || 0) !== (active.get(selected.id) || 0)) continue;
    const samePriority = (other.priority || 999) === (selected.priority || 999);
    const smart = smartNewSession && provider === 'codex';
    if (!samePriority && !smart) continue;
    const ms = average(provider, requestedModel, other.id, now);
    if (ms == null || ms >= best) continue;
    baseline ??= quota(selected);
    const peer = quota(other);
    if (!samePriority || peer.signature !== baseline.signature) {
      // Cross ordinal priority only for a meaningful improvement with comparable headroom.
      if (!smart || original-ms < Math.max(500,original*.2) || !baseline.safe || !peer.safe ||
          peer.reset !== baseline.reset || peer.rows.length !== baseline.rows.length) continue;
      if (!baseline.rows.every(row => peer.rows.some(r => r.key === row.key &&
          getQuotaRemainingPercentage(r) >= getQuotaRemainingPercentage(row)-5))) continue;
    }
    best = ms;
    winner = other;
  }
  return winner;
}
