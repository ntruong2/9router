import { NextResponse } from "next/server";
import { getSpeedRows, SPEED_PERIODS } from "@/lib/db/index.js";
import { buildSpeedStats } from "@/shared/services/speedStats.js";
import { readLiveSpeed } from "@/shared/services/liveSpeed.js";

export const dynamic = "force-dynamic";

// Only cache aggregates, bounded to one entry per supported period per worker.
const cache = new Map();
function speedStats(period) {
  const previous = cache.get(period);
  if (previous && previous.expires > Date.now()) return previous.result;
  const entry = { expires: Infinity };
  entry.result = getSpeedRows(period).then(({ rows, accountNames }) => {
    const stats = buildSpeedStats(rows, { accountNames });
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
    return NextResponse.json({ period, ...await speedStats(period), live: readLiveSpeed() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[API] Failed to get speed stats:", error);
    return NextResponse.json({ error: "Failed to fetch speed stats" }, { status: 500 });
  }
}
