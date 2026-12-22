import { NextResponse } from "next/server";
import { getSpeedRows, SPEED_PERIODS } from "@/lib/db/index.js";
import { buildSpeedStatsInSteps } from "@/shared/services/speedStats.js";
import { readLiveSpeed } from "@/shared/services/liveSpeed.js";
import { listPins } from '@/lib/db/repos/sessionPins.js';
import { getProviderConnections } from '@/models';
import { buildPoolOverview } from '@/shared/services/poolOverview.js';
import { getSettings } from '@/lib/db/repos/settingsRepo.js';
import { healthRows } from '@/shared/services/routerHealth.js';
import { cacheSavings } from '@/shared/services/cacheSavings.js';
import { workerResources } from '@/lib/workerResources.js';

let overview;
function readPools() {
  if (!overview || overview.expires <= Date.now()) {
    overview = {expires:Date.now()+60000, result:getProviderConnections({isActive:true})
      .then(rows=>({pools:buildPoolOverview(rows),accounts:rows.map(({id,provider,name,email,smartQuotaSnapshot,quotaEst})=>
        ({id,provider,name,email,smartQuotaSnapshot,quotaEst}))})).catch(()=>null)};
  }
  return overview.result;
}

export const dynamic = "force-dynamic";

// A week of requests barely moves in a minute, and re-reading it is the costly part.
const HISTORY_TTL_MS = { "7d": 60_000 };
const history = new Map();
function speedHistory(period) {
  const previous = history.get(period);
  if (previous && previous.expires > Date.now()) return previous.result;
  const entry = { expires: Infinity };
  entry.result = getSpeedRows(period).then(async ({ rows, accountNames, accountEmails = {} }) => {
    const stats = await buildSpeedStatsInSteps(rows, { accountNames });
    for (const row of stats.byAccount) row.email = accountEmails[row.connectionId];
    stats.cacheSavings = cacheSavings(rows);
    entry.expires = Date.now() + (HISTORY_TTL_MS[period] || 5000);
    return { stats, accountNames };
  }).catch(error => {
    history.delete(period);
    throw error;
  });
  history.set(period, entry);
  return entry.result;
}

// Only cache aggregates, bounded to one entry per supported period per worker.
const cache = new Map();
function speedStats(period) {
  const previous = cache.get(period);
  if (previous && previous.expires > Date.now()) return previous.result;
  const entry = { expires: Infinity };
  entry.result = speedHistory(period).then(async ({ stats: past, accountNames }) => {
    const stats = { ...past };
    const pool = await readPools();
    stats.pools = pool?.pools ?? null;
    stats.health = healthRows(pool?.accounts || [],await getSettings(),globalThis[Symbol.for('9router.sessionLoad')]?.active || new Map());
    stats.sessions = (await listPins()).map(({connectionId,...pin}) => ({
      ...pin, account:accountNames[connectionId] || connectionId.slice(0,8),
    }));
    entry.expires = Date.now() + 5000;
    return stats;
  }).catch(error => {
    cache.delete(period);
    throw error;
  });
  cache.set(period, entry);
  return entry.result;
}

// Dashboard-only (guarded by dashboardGuard's /api/usage prefix). Returns aggregates only:
// no request bodies, keys or tokens.
export async function GET(request) {
  try {
    const period = new URL(request.url).searchParams.get("period") || "24h";
    if (!SPEED_PERIODS.includes(period)) return NextResponse.json({ error: "Invalid period" }, { status: 400 });
    const [stats,resources] = await Promise.all([speedStats(period),workerResources()]);
    return NextResponse.json({ period, ...stats, resources, live: readLiveSpeed() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[API] Failed to get speed stats:", error);
    return NextResponse.json({ error: "Failed to fetch speed stats" }, { status: 500 });
  }
}
