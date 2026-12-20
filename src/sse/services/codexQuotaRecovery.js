/**
 * Recover Codex model locks invalidated by a usage reset outside 9router.
 *
 * A Codex usage_limit_reached response carries resets_at, and the local model
 * lock keeps that deadline. A reset credit consumed in the Codex app (or any
 * other out-of-band reset) frees the upstream window immediately, but the lock
 * would keep rejecting requests until the old deadline. Before reporting every
 * account as limited, ask the usage endpoint whether the limit is still in
 * force and clear the stale lock when it is not.
 */

import { getProviderConnections, updateProviderConnection } from "@/lib/localDb";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { isModelLockActive, MODEL_LOCK_PREFIX } from "open-sse/services/accountFallback.js";
import { getCodexUsage } from "open-sse/services/usage.js";
import { refreshAndUpdateCredentials } from "@/app/api/usage/[connectionId]/route.js";
import * as log from "../utils/logger.js";
import { buildQuotaSnapshot } from '@/shared/services/smartQuota.js';

// A genuinely limited account keeps failing requests, so cap the probes at one
// usage read per connection every 3 min instead of adding one GET per request.
const PROBE_TTL_MS = 180_000;
const probeTimes = new Map();

function buildProxyOptions(config) {
  return {
    connectionProxyEnabled: config.connectionProxyEnabled === true,
    connectionProxyUrl: config.connectionProxyUrl || "",
    connectionNoProxy: config.connectionNoProxy || "",
    vercelRelayUrl: config.vercelRelayUrl || "",
    strictProxy: false,
  };
}

const inFlight=new Set();
export function lockGuard(conn) {
  return {expectedLocks:Object.fromEntries(Object.entries(conn).filter(([key])=>
    key.startsWith(MODEL_LOCK_PREFIX) || key.startsWith('codexLimit_') || key==='lastErrorAt' || key==='errorCode'))};
}

export function codexWindowAvailable(conn,usage,key) {
  const model=key.slice(MODEL_LOCK_PREFIX.length);
  const kind=conn[`codexLimit_${model}`];
  if (kind && kind!=='quota') return false;
  const family=/(?:^|-)spark(?:-|$)/i.test(model)?'spark':/(?:^|-)review(?:-|$)/i.test(model)?'review':'';
  const flag=family?`${family}LimitReached`:'limitReached';
  const prefix=family?`${family}_`:'';
  if (usage?.[flag]!==false) return false;
  const windows=['session','weekly'].map(k=>usage.quotas?.[prefix+k]).filter(Boolean);
  if (!windows.length) return !kind && !family;
  return windows.every(q=>{
    const left=q.remainingPercentage??q.remaining??(q.total-q.used);
    return Number.isFinite(left)?left>0:!kind && !family;
  });
}

async function probeConnection(conn, refreshOnly=false) {
  const now=Date.now();
  if (inFlight.has(conn.id) || now-(probeTimes.get(conn.id)??-Infinity)<PROBE_TTL_MS) return false;
  probeTimes.set(conn.id,now);
  inFlight.add(conn.id);
  let connection = conn;
  try {
    const proxyConfig = await resolveConnectionProxyConfig(connection.providerSpecificData || {});
    const proxyOptions = buildProxyOptions(proxyConfig);

    try {
      const refreshed = await refreshAndUpdateCredentials(connection, false, proxyOptions);
      connection = refreshed.connection || connection;
    } catch (refreshError) {
      log.debug("AUTH", `codex | refresh before usage probe failed: ${refreshError.message}`);
    }
    if (!connection.accessToken) return false;

    const fetchedAt=new Date().toISOString();
    const usage = await getCodexUsage(connection.accessToken, proxyOptions);
    const smartQuotaSnapshot=!usage?.message && buildQuotaSnapshot(usage?.quotas,fetchedAt);
    if (smartQuotaSnapshot) await updateProviderConnection(connection.id,{smartQuotaSnapshot});
    // A nonempty balance cannot disprove a fresh requests-per-minute rejection.
    if (refreshOnly) return false;
    if (!usage || usage.message) return false;
    const active=Object.keys(conn).filter(k=>k.startsWith(MODEL_LOCK_PREFIX) && Date.parse(conn[k])>Date.now());
    const released=active.filter(k=>codexWindowAvailable(conn,usage,k));
    if (!released.length) return false;
    const update=Object.fromEntries(released.map(k=>[k,null]));
    if (released.length===active.length) Object.assign(update,{testStatus:'active',lastError:null,errorCode:null,lastErrorAt:null,backoffLevel:0});
    if (await updateProviderConnection(connection.id,update,lockGuard(conn))===null) return false;
    log.info("AUTH", `codex | upstream usage reset detected, cleared locks for ${connection.id?.slice(0, 8)}`);
    return true;
  } catch (error) {
    log.debug("AUTH", `codex | usage recovery probe failed: ${error.message}`);
    return false;
  } finally {
    inFlight.delete(conn.id);
  }
}

export async function refreshCodexAfter429(conn) {
  if (conn?.provider!=='codex' || !conn.id || conn.isActive===false) return false;
  return probeConnection(conn,true);
}

/**
 * Probe locked Codex connections and clear locks the upstream has released.
 * @param {string} providerId - resolved provider id
 * @param {string|null} model - requested model
 * @returns {Promise<boolean>} true when at least one connection was unlocked
 */
export async function recoverCodexRateLimitLocks(providerId, model, activeConnections) {
  if (providerId !== "codex") return false;

  try {
    const connections = activeConnections ?? await getProviderConnections({ provider: providerId, isActive: true });
    const now = Date.now();
    for (const [id, probedAt] of probeTimes) {
      if (now - probedAt >= PROBE_TTL_MS) probeTimes.delete(id);
    }

    const locked = connections.filter((conn) =>
      isModelLockActive(conn, model) && Number(conn.errorCode) === 429
    );
    if (locked.length === 0) return false;

    let recovered = false;
    for (const conn of locked) {
      if (await probeConnection(conn)) recovered = true;
    }
    return recovered;
  } catch (error) {
    log.debug("AUTH", `codex | usage recovery failed: ${error.message}`);
    return false;
  }
}
