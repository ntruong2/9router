// Speed statistics from usage history rows that carry latency (meta.ttftMs / meta.totalMs).
// Pure functions: the repo loads rows, the API returns the summary, the dashboard renders it.

export const SPEED_CONTEXT_BUCKETS = [
  { key: "<32K", max: 32_000 },
  { key: "32K-128K", max: 128_000 },
  { key: "128K-200K", max: 200_000 },
  { key: ">200K", max: Infinity },
];

// Thresholds for the "smoothness" label, on time to first token (what the user waits for).
export const SPEED_RATING_THRESHOLDS = {
  smooth: { p50: 3000, p90: 8000 },
  normal: { p50: 8000 },
};

const MIN_GENERATION_MS = 200;
const MIN_OUTPUT_TOKENS = 20;
const RECENT_LIMIT = 60;

function finite(value) {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function percentile(ordered, p) {
  if (!ordered.length) return null;
  const index = Math.min(ordered.length - 1, Math.max(0, Math.ceil((p / 100) * ordered.length) - 1));
  return ordered[index];
}

export function rateSpeed(p50Ttft, p90Ttft) {
  if (p50Ttft === null) return "unknown";
  const { smooth, normal } = SPEED_RATING_THRESHOLDS;
  if (p50Ttft <= smooth.p50 && (p90Ttft === null || p90Ttft <= smooth.p90)) return "smooth";
  if (p50Ttft <= normal.p50) return "normal";
  return "slow";
}

export function contextBucket(inputTokens) {
  return SPEED_CONTEXT_BUCKETS.find(({ max }) => inputTokens < max)?.key || ">200K";
}

/** Normalize one usage history row into a speed sample, or null when it has no latency. */
export function toSpeedSample(row) {
  const meta = row?.meta && typeof row.meta === "object" ? row.meta : {};
  const totalMs = finite(meta.totalMs);
  if (totalMs === null) return null;
  const ttft = finite(meta.ttftMs);
  const ttftMs = ttft !== null && ttft <= totalMs ? ttft : null;
  const tokens = row.tokens && typeof row.tokens === "object" ? row.tokens : {};
  const inputTokens = finite(tokens.prompt_tokens ?? tokens.input_tokens ?? row.promptTokens) ?? 0;
  const outputTokens = finite(tokens.completion_tokens ?? tokens.output_tokens ?? row.completionTokens) ?? 0;
  const cachedTokens = finite(tokens.cached_tokens ?? tokens.cache_read_input_tokens) ?? 0;
  const generationMs = ttftMs !== null ? totalMs - ttftMs : null;
  const outputTps = generationMs !== null && generationMs >= MIN_GENERATION_MS && outputTokens >= MIN_OUTPUT_TOKENS
    ? (outputTokens / generationMs) * 1000
    : null;
  return {
    timestamp: row.timestamp,
    provider: row.provider || "unknown",
    model: row.model || "unknown",
    connectionId: row.connectionId || null,
    ttftMs,
    routeMs: finite(meta.routeMs),
    prepareMs: finite(meta.prepareMs),
    upstreamMs: finite(meta.upstreamMs),
    afterHeadersMs: finite(meta.headersMs) !== null && finite(meta.firstTextMs) !== null && meta.firstTextMs >= meta.headersMs
      ? meta.firstTextMs - meta.headersMs : null,
    totalMs,
    inputTokens,
    outputTokens,
    cacheRatio: inputTokens > 0 ? Math.min(1, cachedTokens / inputTokens) : null,
    outputTps,
  };
}

// Typed arrays sort numbers natively, several times faster than a comparator on a week of rows.
function sorted(values) {
  return new Float64Array(values.filter((v) => v !== null && Number.isFinite(v))).sort();
}

function summarize(samples) {
  const ttfts = sorted(samples.map((s) => s.ttftMs));
  const totals = sorted(samples.map((s) => s.totalMs));
  const tps = sorted(samples.map((s) => s.outputTps));
  const inputs = sorted(samples.map((s) => s.inputTokens));
  const caches = samples.map((s) => s.cacheRatio).filter((v) => v !== null);
  const p50Ttft = percentile(ttfts, 50);
  const p90Ttft = percentile(ttfts, 90);
  return {
    requests: samples.length,
    streamed: ttfts.length,
    p50TtftMs: p50Ttft,
    avgTtftMs: ttfts.length ? ttfts.reduce((sum, ms) => sum + ms, 0) / ttfts.length : null,
    p95TtftMs: percentile(ttfts, 95),
    p90TtftMs: p90Ttft,
    p50TotalMs: percentile(totals, 50),
    p90TotalMs: percentile(totals, 90),
    p50OutputTps: percentile(tps, 50),
    p50InputTokens: percentile(inputs, 50),
    avgCacheRatio: caches.length ? caches.reduce((a, b) => a + b, 0) / caches.length : null,
    rating: rateSpeed(p50Ttft, p90Ttft),
  };
}

function groupBy(samples, keyOf) {
  const groups = new Map();
  for (const sample of samples) {
    const key = keyOf(sample);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sample);
  }
  return groups;
}

/**
 * @param {Array} rows usage history rows ({ timestamp, provider, model, connectionId, tokens, meta })
 * @param {{ accountNames?: Record<string,string> }} options
 */
export function buildSpeedStats(rows, options) {
  const steps = speedStatsSteps(rows, options);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/** Same result, but lets other requests run between steps: a busy week is 100k rows. */
export async function buildSpeedStatsInSteps(rows, options) {
  const steps = speedStatsSteps(rows, options);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function* speedStatsSteps(rows, { accountNames = {} } = {}) {
  const samples = (Array.isArray(rows) ? rows : []).map(toSpeedSample).filter(Boolean)
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));

  const slowModels = new Map();
  yield;
  const byModel = [];
  for (const [key, list] of groupBy(samples, (s) => `${s.provider}/${s.model}`)) {
    yield;
    const summary = summarize(list);
    if (summary.streamed >= 10) {
      const groups = groupBy(list.filter(s => s.connectionId && s.ttftMs !== null), s => s.connectionId);
      for (const [id, group] of groups) {
        if (group.length < 5 || summary.streamed - group.length < 5) continue;
        const median = percentile(sorted(group.map(s => s.ttftMs)), 50);
        if (median < Math.max(3000, 2 * summary.p50TtftMs)) continue;
        if (!slowModels.has(id)) slowModels.set(id, []);
        slowModels.get(id).push(key);
      }
    }
    const [provider] = key.split("/");
    const buckets = groupBy(list, (s) => contextBucket(s.inputTokens));
    const byContext = [];
    for (const { key: bucket } of SPEED_CONTEXT_BUCKETS) {
      if (!buckets.has(bucket)) continue;
      yield;
      byContext.push({ bucket, ...summarize(buckets.get(bucket)) });
    }
    byModel.push({
      key,
      provider,
      model: key.slice(provider.length + 1),
      ...summary,
      byContext,
      recent: list.slice(-RECENT_LIMIT).map(({ timestamp, ttftMs, totalMs, inputTokens }) => ({ timestamp, ttftMs, totalMs, inputTokens })),
    });
  }
  byModel.sort((a, b) => b.requests - a.requests);
  yield;

  const byAccount = [];
  for (const [connectionId, list] of groupBy(samples.filter((s) => s.connectionId), (s) => s.connectionId)) {
    yield;
    byAccount.push({
      connectionId,
      name: accountNames[connectionId] || connectionId.slice(0, 8),
      slowModels: slowModels.get(connectionId) || [],
      provider: list[0].provider,
      ...summarize(list),
    });
  }
  byAccount.sort((a, b) => b.requests - a.requests);
  yield;

  const overall = summarize(samples);
  for (const name of ['Route','Prepare','Upstream','AfterHeaders']) {
    yield;
    const field = name[0].toLowerCase() + name.slice(1) + 'Ms';
    const times = sorted(samples.map(s => s[field]));
    overall[`p50${name}Ms`] = percentile(times, 50);
  }
  return { overall, byModel, byAccount };
}
