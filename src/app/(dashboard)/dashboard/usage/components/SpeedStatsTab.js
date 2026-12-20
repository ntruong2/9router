"use client";

import { Fragment, useEffect, useState } from "react";
import Card from "@/shared/components/Card";
import CodexHistory from './CodexHistory';
import { SegmentedControl } from "@/shared/components";
import { SPEED_RATING_THRESHOLDS } from "@/shared/services/speedStats.js";

const PERIODS = [
  { value: "1h", label: "1h" },
  { value: "6h", label: "6h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
];
const REFRESH_MS = 30_000;

const RATING = {
  smooth: { label: "Smooth", className: "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", bar: "bg-emerald-500" },
  normal: { label: "Normal", className: "border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300", bar: "bg-amber-500" },
  slow: { label: "Slow", className: "border-red-500/20 bg-red-500/10 text-red-700 dark:text-red-300", bar: "bg-red-500" },
  unknown: { label: "No TTFT", className: "border-border bg-surface text-text-muted", bar: "bg-text-muted" },
};

const fmtMs = (ms) => (ms === null || ms === undefined ? "—" : ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);
const fmtTokens = (n) => (n === null || n === undefined ? "—" : n >= 1000 ? `${Math.round(n / 1000)}K` : String(Math.round(n)));
const fmtTps = (n) => (n === null || n === undefined ? "—" : `${n.toFixed(0)} tok/s`);
const fmtPct = (n) => (n === null || n === undefined ? "—" : `${Math.round(n * 100)}%`);

function ratingFor(ms) {
  if (ms === null || ms === undefined) return "unknown";
  if (ms <= SPEED_RATING_THRESHOLDS.smooth.p50) return "smooth";
  if (ms <= SPEED_RATING_THRESHOLDS.normal.p50) return "normal";
  return "slow";
}

function RatingBadge({ rating }) {
  const style = RATING[rating] || RATING.unknown;
  return <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${style.className}`}>{style.label}</span>;
}

function Stat({ label, value, hint }) {
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-surface/80 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">{label}</p>
      <p className="mt-1 truncate text-lg font-bold tabular-nums text-text-primary">{value}</p>
      {hint && <p className="mt-0.5 truncate text-[11px] text-text-muted">{hint}</p>}
    </div>
  );
}

// Recent requests as bars: height = time to first token (total time when not streamed).
function RecentBars({ recent }) {
  const values = recent.map((r) => r.ttftMs ?? r.totalMs);
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-16 items-end gap-[2px]" aria-label="Recent requests, time to first token">
      {recent.map((r, i) => {
        const value = values[i];
        return (
          <div
            key={`${r.timestamp}-${i}`}
            className={`min-w-[3px] flex-1 rounded-t ${RATING[ratingFor(value)].bar}`}
            style={{ height: `${Math.max(4, (value / max) * 100)}%` }}
            title={`${new Date(r.timestamp).toLocaleTimeString()} · TTFT ${fmtMs(r.ttftMs)} · total ${fmtMs(r.totalMs)} · in ${fmtTokens(r.inputTokens)}`}
          />
        );
      })}
    </div>
  );
}

export default function SpeedStatsTab() {
  const [period, setPeriod] = useState("24h");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [sessionLimit, setSessionLimit] = useState(10);

  useEffect(() => {
    const controller = new AbortController();
    const load = () => fetch(`/api/usage/speed?period=${period}`, { cache: "no-store", signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((next) => { setData(next); setError(null); })
      .catch((err) => { if (err.name !== "AbortError") setError(err.message); });
    let timer;
    let pending = false;
    const refresh = async () => {
      clearTimeout(timer);
      if (pending || document.hidden || controller.signal.aborted) return;
      pending = true;
      await load();
      pending = false;
      if (!document.hidden && !controller.signal.aborted) timer = setTimeout(refresh, REFRESH_MS);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [period]);

  const overall = data?.overall;
  const live = data?.live;
  const { smooth, normal } = SPEED_RATING_THRESHOLDS;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <span className="material-symbols-outlined text-[19px]">speed</span>
            </span>
            <div>
              <h2 className="text-sm font-bold tracking-tight text-text-primary">Response speed</h2>
              <p className="text-xs text-text-secondary">TTFT measures the wait for first text, or the first chunk when text is unavailable. Refreshes every 30s.</p>
            </div>
          </div>
          <SegmentedControl options={PERIODS} value={period} onChange={setPeriod} size="sm" />
        </div>
        {error && <p className="text-xs text-red-500">Failed to load speed stats: {error}</p>}
        {live && <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-border py-3 text-xs tabular-nums text-text-secondary">
          <strong className="text-text-primary">{live.running} running · {live.waiting} queued</strong>
          <span>Attempt errors {fmtPct(live.errorRate)}</span>
          <span>Account retries {fmtPct(live.fallbackRate)}</span>
          <span className="sm:ml-auto">{live.attempts} chat attempts on this worker since {new Date(live.since).toLocaleString()}</span>
        </div>}
        {data?.resources && <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs tabular-nums text-text-secondary">
          <strong className="text-text-primary">This worker</strong>
          <span>CPU {data.resources.cpuPct == null ? '—' : `${data.resources.cpuPct.toFixed(1)}%`}</span>
          <span>RSS {Math.round(data.resources.rssBytes/1048576)} MiB</span>
          <span title="Timer delay sampled every 250 ms while Speed is active">Event loop (60s) {data.resources.loop?.samples
            ? `P50 ${data.resources.loop.p50.toFixed(1)} · P95 ${data.resources.loop.p95.toFixed(1)} · Max ${data.resources.loop.max.toFixed(1)} ms (${data.resources.loop.samples} samples)`
            : 'Collecting samples…'}</span>
          <span>HTTP connections {data.resources.connections ?? '—'}</span>
        </div>}
        {data?.cacheSavings && <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs tabular-nums text-text-secondary">
          <strong className="text-text-primary">Cached input: {data.cacheSavings.cached.toLocaleString()} tokens</strong>
          <span>Estimated read savings {data.cacheSavings.usd == null ? '—' : `$${data.cacheSavings.usd.toFixed(4)}`}</span>
          <span>Pricing coverage {fmtPct(data.cacheSavings.cached ? data.cacheSavings.priced/data.cacheSavings.cached : null)} of cached tokens in timed samples</span>
        </div>}
        {overall && overall.requests === 0 && (
          <p className="text-xs text-text-muted">No timed requests in this window yet. Latency is recorded for requests made after this feature was deployed.</p>
        )}
        {overall && overall.requests > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
            <Stat label="Requests" value={overall.requests} hint={`${overall.streamed} streamed`} />
            <Stat label="TTFT mean" value={fmtMs(overall.avgTtftMs)} hint="average wait" />
            <Stat label="TTFT p50" value={fmtMs(overall.p50TtftMs)} hint="typical wait" />
            <Stat label="TTFT p95" value={fmtMs(overall.p95TtftMs)} hint={`p90 ${fmtMs(overall.p90TtftMs)}`} />
            <Stat label="Output speed" value={fmtTps(overall.p50OutputTps)} hint="p50 after first token" />
            <div className="flex min-w-0 flex-col justify-between rounded-xl border border-border/70 bg-surface/80 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Overall</p>
              <div className="mt-1"><RatingBadge rating={overall.rating} /></div>
              <p className="mt-0.5 truncate text-[11px] text-text-muted">median context {fmtTokens(overall.p50InputTokens)}</p>
            </div>
          </div>
        )}
        {overall?.p50UpstreamMs != null && <div className="text-xs text-text-secondary">
          <h3 className="mb-2 font-semibold text-text-primary">Stream timing · median per stage</h3>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Routing incl. retries",overall.p50RouteMs],["Preparation",overall.p50PrepareMs],["Upstream executor",overall.p50UpstreamMs],["Headers to text",overall.p50AfterHeadersMs]].map(([label,ms]) => (
              <div key={label}><dt>{label}</dt><dd className="mt-1 text-sm font-semibold tabular-nums text-text-primary">{fmtMs(ms)}</dd></div>
            ))}
          </dl>
        </div>}
        <p className="text-[11px] text-text-muted">
          Smooth: TTFT p50 ≤ {smooth.p50 / 1000}s and p90 ≤ {smooth.p90 / 1000}s · Normal: p50 ≤ {normal.p50 / 1000}s · Slow: above that.
          Large contexts raise TTFT even with a high cache rate — compare the context columns before blaming the account.
        </p>
      </Card>

      {data?.byModel?.length > 0 && (
        <Card className="min-w-0 overflow-hidden p-0">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">By model</div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-bg-subtle text-[10px] uppercase tracking-wider text-text-muted">
                <tr>
                  <th className="px-4 py-2">Model</th>
                  <th className="px-3 py-2 text-right">Req</th>
                  <th className="px-3 py-2 text-right">TTFT p50</th>
                  <th className="px-3 py-2 text-right">TTFT p90</th>
                  <th className="px-3 py-2 text-right">Total p50</th>
                  <th className="px-3 py-2 text-right">Output</th>
                  <th className="px-3 py-2 text-right">Context p50</th>
                  <th className="px-3 py-2 text-right">Cache</th>
                  <th className="px-4 py-2">Rating</th>
                </tr>
              </thead>
              <tbody>
                {data.byModel.map((row) => (
                  <Fragment key={row.key}>
                    <tr
                      className="cursor-pointer border-t border-border/60 hover:bg-bg-hover"
                      onClick={() => setExpanded(expanded === row.key ? null : row.key)}
                    >
                      <td className="max-w-[260px] truncate px-4 py-2 font-medium text-text-primary" title={row.key}>
                        <span className="material-symbols-outlined mr-1 align-middle text-[14px] text-text-muted">{expanded === row.key ? "expand_more" : "chevron_right"}</span>
                        {row.key}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.requests}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p50TtftMs)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p90TtftMs)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p50TotalMs)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtTps(row.p50OutputTps)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(row.p50InputTokens)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtPct(row.avgCacheRatio)}</td>
                      <td className="px-4 py-2"><RatingBadge rating={row.rating} /></td>
                    </tr>
                    {expanded === row.key && (
                      <tr className="border-t border-border/40 bg-bg-subtle">
                        <td colSpan={9} className="px-4 py-3">
                          <div className="grid gap-4 md:grid-cols-2">
                            <div>
                              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-text-muted">Last {row.recent.length} requests (TTFT)</p>
                              <RecentBars recent={row.recent} />
                            </div>
                            <div>
                              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-text-muted">TTFT by context size</p>
                              <table className="w-full text-xs">
                                <tbody>
                                  {row.byContext.map((b) => (
                                    <tr key={b.bucket} className="border-t border-border/40 first:border-t-0">
                                      <td className="py-1 font-medium">{b.bucket}</td>
                                      <td className="py-1 text-right tabular-nums text-text-muted">{b.requests} req</td>
                                      <td className="py-1 text-right tabular-nums">p50 {fmtMs(b.p50TtftMs)}</td>
                                      <td className="py-1 text-right tabular-nums">p90 {fmtMs(b.p90TtftMs)}</td>
                                      <td className="py-1 pl-2 text-right"><RatingBadge rating={b.rating} /></td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <CodexHistory />
      {data?.health?.length>0 && <Card className="min-w-0 overflow-hidden p-0">
        <div className="border-b border-border px-4 py-3">
          <h3 className="text-sm font-semibold text-text-primary">Account reliability</h3>
          <p className="mt-1 text-xs text-text-secondary">Last 15 minutes on this worker, up to 100 account and model pairs. Scores use errors, first text speed, variability and quota. A dash means insufficient data.</p>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs tabular-nums">
          <thead className="bg-bg-subtle text-text-secondary"><tr>{['Account','Model','Score / 100','Active / limit','Est. depletion'].map((title,i)=><th key={title} scope="col" className={`px-4 py-2 ${i>1?'text-right':''}`}>{title}</th>)}</tr></thead>
          <tbody className="divide-y divide-border text-text-primary">{data.health.map((row,i)=><tr key={i}>
            <td className="max-w-[220px] truncate px-4 py-2" title={row.account}>{row.account}</td><td className="px-4 py-2">{row.provider}/{row.model}</td>
            <td className="px-4 py-2 text-right">{row.score ?? '—'}</td><td className="px-4 py-2 text-right">{row.active} / {row.limit ?? '∞'}</td>
            <td className="px-4 py-2 text-right">{row.minutes==null?'—':`${row.minutes} min`}</td>
          </tr>)}</tbody>
        </table></div>
      </Card>}
      {data?.pools === null && <p className="text-sm text-text-secondary">Quota data unavailable. Retrying in one minute.</p>}
      {data?.pools?.length > 0 && (
        <Card className="min-w-0 overflow-hidden p-0">
          <div className="border-b border-border px-4 py-3">
            <h3 className="text-sm font-semibold text-text-primary">Quota by provider</h3>
            <p className="mt-1 text-xs text-text-secondary">Current averages per window. Counts show fresh samples. Estimates cover the next 24 hours at recent usage rates.</p>
          </div>
          <div className="divide-y divide-border">
            {data.pools.map(pool => <div key={pool.provider} className="space-y-2 px-4 py-3 text-xs tabular-nums text-text-secondary">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <strong className="break-all text-sm text-text-primary">{pool.provider}</strong>
                <span>Measured {pool.measured} of {pool.enabled} enabled</span>
                <span>Reset within 30 min with quota to spare: {pool.resetSoon}</span>
                <span>First estimated depletion: {pool.forecastMinutes == null ? '—' : `${pool.forecastMinutes} min`}</span>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {pool.windows.length ? pool.windows.map(w=><span key={w.key} className="break-all">{w.key} <strong className="text-text-primary">{fmtPct(w.remaining/100)}</strong> left ({w.count})</span>) : 'No fresh quota samples.'}
              </div>
              {(pool.emptySoon > 0 || pool.slow > 0) && <div className="flex flex-wrap gap-x-4 font-medium text-amber-800 dark:text-amber-300">
                {pool.emptySoon > 0 && <span>May run out within 1 hour: {pool.emptySoon}</span>}
                {pool.slow > 0 && <span>Accounts with median first text ≥ 10 s: {pool.slow}</span>}
              </div>}
            </div>)}
          </div>
        </Card>
      )}
      {data?.sessions && (
        <Card className="min-w-0 overflow-hidden p-0">
          <div className="border-b border-border px-4 py-3">
            <h3 className="text-sm font-semibold text-text-primary">Pinned sessions · {data.sessions.length}</h3>
            <p className="mt-1 text-xs text-text-secondary">Cache drops: from 80% or more to below 50% on requests with at least 4,096 input tokens. Changes shown are possible clues.</p>
            <p className="mt-1 text-xs text-text-secondary">Sessions expire after 6 hours of inactivity. Switches and cached input are measured over each session, regardless of the selected period. A dash means no cache data was reported.</p>
          </div>
          {!data.sessions.length ? <p className="p-4 text-sm text-text-secondary">No active pins with a stable session ID.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs tabular-nums">
                <thead className="bg-bg-subtle text-text-secondary"><tr>
                  {['App / session','Provider','Current account','Switches','Cached input','Last routed'].map((label,i)=><th key={label} scope="col" className={`px-4 py-2 ${i>=3?'text-right':''}`}>{label}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-border text-text-primary">
                  {data.sessions.slice(0,sessionLimit).map(pin=><tr key={pin.session}>
                    <td className="px-4 py-2"><strong>{pin.clientApp || 'Unknown'}</strong><div className="font-mono text-text-secondary">{pin.session}</div></td><td className="px-4 py-2">{pin.provider}</td>
                    <td className="max-w-[240px] truncate px-4 py-2" title={pin.account}>{pin.account}</td>
                    <td className={`px-4 py-2 text-right ${pin.switches?'font-semibold text-amber-800 dark:text-amber-300':''}`}>{pin.switches}</td>
                    <td className="px-4 py-2 text-right">{fmtPct(pin.cacheRatio)}
                      {pin.cacheDrops > 0 && <div className="font-medium text-amber-800 dark:text-amber-300">Drops: {pin.cacheDrops} · Latest sample: {fmtPct(pin.lastCache)}<br/>Last drop: {pin.changes.join(', ') || 'no tracked change'}</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">{new Date(pin.updated).toLocaleTimeString()}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          )}
          {sessionLimit<data.sessions.length && <button type="button" className="px-4 py-3 text-xs font-semibold text-primary" onClick={()=>setSessionLimit(n=>n+25)}>Show more sessions</button>}
        </Card>
      )}

      {data?.byAccount?.length > 0 && (
        <Card className="min-w-0 overflow-hidden p-0">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">By account
            <p className="mt-1 text-xs font-normal text-text-secondary">Flagged when median TTFT reaches 3s and twice the model median, with at least 5 samples each for the account and other accounts combined.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-bg-subtle text-[10px] uppercase tracking-wider text-text-muted">
                <tr>
                  <th className="px-4 py-2">Account</th>
                  <th className="px-3 py-2">Provider</th>
                  <th className="px-3 py-2 text-right">Req</th>
                  <th className="px-3 py-2 text-right">TTFT p50</th>
                  <th className="px-3 py-2 text-right">TTFT p90</th>
                  <th className="px-3 py-2 text-right">Output</th>
                  <th className="px-3 py-2 text-right">Context p50</th>
                  <th className="px-4 py-2">Rating</th>
                </tr>
              </thead>
              <tbody>
                {data.byAccount.map((row) => (
                  <tr key={row.connectionId} className="border-t border-border/60">
                    <td className="max-w-[240px] truncate px-4 py-2 font-medium text-text-primary" title={row.name}>{row.name}
                      {row.slowModels?.length > 0 && <span className="block whitespace-normal break-words text-amber-800 dark:text-amber-300">Slower on {row.slowModels.join(', ')}</span>}
                    </td>
                    <td className="px-3 py-2 text-text-muted">{row.provider}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.requests}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p50TtftMs)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p90TtftMs)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtTps(row.p50OutputTps)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(row.p50InputTokens)}</td>
                    <td className="px-4 py-2"><RatingBadge rating={row.rating} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
