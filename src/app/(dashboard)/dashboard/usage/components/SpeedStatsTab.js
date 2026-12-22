"use client";

import { Fragment, useEffect, useState } from "react";
import Card from "@/shared/components/Card";
import CodexHistory from './CodexHistory';
import SpeedHeading from './SpeedHeading';
import MoreRows from './MoreRows';
import { filterAccounts, filterSessions, sortModels, groupPools, windowLabel } from './speedFilters';
import Badge from '@/shared/components/Badge';
import './speed.css';
import ProviderIcon from '@/shared/components/ProviderIcon';
import { SegmentedControl } from "@/shared/components";
import { SPEED_RATING_THRESHOLDS } from "@/shared/services/speedStats.js";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { getColorClasses } from "./ProviderLimits/QuotaTable";

const PERIODS = [
  { value: "1h", label: "1h" },
  { value: "6h", label: "6h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
];
const REFRESH_MS = 30_000;
// The page tabs above already have an "Overview".
const sections = ['Overview','Models','Accounts','Sessions','History'].map(value=>({value,label:value==='Overview'?'Summary':value}));
const providerName = id => AI_PROVIDERS[id]?.name || id;

const initialLimits = {accounts:10,models:10,reliability:5,providers:5,sessions:10};
const appIcons = new Map(Object.entries({OpenCode:'opencode', 'Codex CLI':'codex', 'Claude Code':'claude', Cursor:'cursor', Cline:'cline', Antigravity:'antigravity'}));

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
  return <Badge size="sm" dot variant={({smooth:'success',normal:'warning',slow:'error'})[rating] || 'default'}>{style.label}</Badge>;
}

function PoolWindow({provider, quota}) {
  const label = windowLabel(quota.key, provider);
  const left = Math.round(quota.remaining);
  const colors = getColorClasses(left);
  return <span className="col-span-full grid min-w-0 grid-cols-[8.75rem_minmax(0,1fr)_4rem] items-center gap-2 lg:col-span-1">
    <span className="truncate" title={label}>{label}</span>
    <span role="progressbar" aria-label={`${label} remaining`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={left} className={`h-1 overflow-hidden rounded-full ${colors.bgLight}`}>
      <span className={`block h-full rounded-full ${colors.bg}`} style={{width:`${left}%`}}/>
    </span>
    <strong className={`text-right font-semibold ${colors.text}`}>{left}% left</strong>
  </span>;
}

function OverviewStatus({data}) {
  const {resources, pools, byAccount} = data;
  const risk = pools?.filter(p=>p.emptySoon>0 || p.slow>0) ?? [];
  const flagged = byAccount?.filter(a=>a.slowModels?.length).length ?? 0;
  return <Card padding="sm" className="grid gap-4 text-xs text-text-secondary sm:grid-cols-2">
    <div>
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-text-main"><span aria-hidden="true" className="material-symbols-outlined text-[16px] text-primary">speed</span>Worker resources</h3>
      {resources ? <div className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
        <span>CPU <strong>{resources.cpuPct==null?'—':resources.cpuPct.toFixed(1)+'%'}</strong></span>
        <span>Memory <strong>{Math.round(resources.rssBytes/1048576)} MiB</strong></span>
        <span title="How long the server's event loop lags, sampled over the last minute">Event loop p95 <strong>{resources.loop?.samples?resources.loop.p95.toFixed(1)+' ms':'—'}</strong></span>
      </div> : 'No resource samples yet.'}
    </div>
    <div className="sm:border-l sm:border-border sm:pl-4">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-text-main"><span aria-hidden="true" className="material-symbols-outlined text-[16px] text-primary">notifications_active</span>Alerts</h3>
      {!risk.length && !flagged && (pools?.some(p=>p.measured) ? 'No current quota or speed alerts.' : 'Waiting for quota samples.')}
      {risk.map(p=><p key={p.provider} className="text-amber-800 dark:text-amber-300"><strong>{providerName(p.provider)}</strong> · {[p.emptySoon>0 && `${p.emptySoon} may run out within 1h`,p.slow>0 && `${p.slow} with median TTFT ≥ 10s`].filter(Boolean).join(' · ')}</p>)}
      {flagged>0 && <p className="text-amber-800 dark:text-amber-300">Slower than model baseline: {flagged} {flagged===1?'account':'accounts'}</p>}
    </div>
  </Card>;
}

function Stat({ label, value, hint, warning=false }) {
  return (
    <div className="min-w-0 px-2 py-2 sm:px-4">
      <p className="text-xs font-medium text-text-secondary">{label}</p>
      <p className={`mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl ${warning?'text-amber-800 dark:text-amber-300':'text-text-primary'}`}>{value}</p>
      <p className="mt-1 text-[11px] text-text-secondary">{hint}</p>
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
            className={`min-w-0 flex-1 rounded-t ${RATING[ratingFor(value)].bar}`}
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
  const [section,setSection] = useState('Overview');
  const [modelSort,setModelSort]=useState('requests');
  const [accountQuery,setAccountQuery]=useState('');
  const [slowOnly,setSlowOnly]=useState(false);
  const [sessionFilter,setSessionFilter]=useState('all');
  const field='lg-inset h-10 max-w-full min-w-0 rounded-full px-3 text-base text-text-main sm:text-sm';
  function resetAccounts() {
    setLimits(old=>({...old,accounts:initialLimits.accounts,reliability:initialLimits.reliability}));
  }
  const [limits,setLimits] = useState(initialLimits);
  const more = (label,rows) => <MoreRows label={label} count={rows.length} initial={initialLimits[label]} limit={limits[label]} onLimit={n=>setLimits(old=>({...old,[label]:n}))}/>;
  const [openRows,setOpenRows] = useState({});
  const disclosure = key => ({open:!!openRows[key],onToggle:event=>{
    const open=event.currentTarget.open;
    setOpenRows(old=>!!old[key]===open?old:{...old,[key]:open});
  }});
  function changePeriod(next) {
    if(next===period) return;
    setPeriod(next);
    setLimits(initialLimits);
    setExpanded(null);
    setData(null);
    setLoading(true);
    setError(null);
  }
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const load = () => fetch(`/api/usage/speed?period=${period}`, { cache: "no-store", signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((next) => { if (!controller.signal.aborted) { setData({...next,updated:Date.now()}); setError(null); } })
      .catch((err) => { if (err.name !== "AbortError") setError(err.message); });
    let timer;
    let pending = false;
    const refresh = async () => {
      clearTimeout(timer);
      if (pending || document.hidden || controller.signal.aborted) return;
      pending = true;
      setLoading(true);
      await load();
      if (!controller.signal.aborted) setLoading(false);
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
  }, [period, revision]);

  const overall = data?.overall;
  const {visible,missing}=groupPools(section==='Overview' ? data?.pools ?? [] : []);
  const models=section==='Models'?sortModels(data?.byModel??[],modelSort):[];
  const {accounts,health}=section==='Accounts'?filterAccounts(data,accountQuery,slowOnly):{accounts:[],health:[]};
  const sessions=section==='Sessions'?filterSessions(data?.sessions??[],sessionFilter):[];
  const live = data?.live;
  const { smooth, normal } = SPEED_RATING_THRESHOLDS;

  return (
    <div data-speed="" className="flex min-w-0 flex-col gap-4">
      <Card padding="none" className="flex min-w-0 flex-col gap-3 p-3 sm:gap-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <SpeedHeading icon="speed" title="Response speed">
              TTFT measures time to first text, or first chunk if text is unavailable. Large contexts can increase TTFT. Smooth: p50 ≤ {smooth.p50/1000}s and p90 ≤ {smooth.p90/1000}s. Normal: p50 ≤ {normal.p50/1000}s. Slow: above that. Refreshes every 30s.
            </SpeedHeading>
            {overall?.requests>0 && <RatingBadge rating={overall.rating}/>}
          </div>
          <div className="flex items-center justify-between gap-2">
            <SegmentedControl ariaLabel="Speed period" className="max-sm:flex-1 max-sm:[&_button]:flex-1 max-sm:[&_button]:px-1" options={PERIODS} value={period} onChange={changePeriod} size="sm" />
            <button type="button" aria-label="Refresh speed" disabled={loading} onClick={()=>setRevision(n=>n+1)} className="lg-inset flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-surface-2">
              <span className={`material-symbols-outlined ${loading?'motion-safe:animate-spin':''}`} style={{fontSize:18}}>refresh</span>
            </button>
          </div>
        </div>
        {error && <p className="text-xs text-red-500">Failed to load speed stats: {error}</p>}
        {loading && !data && <p role="status" className="text-xs text-text-secondary">Loading speed metrics…</p>}
        {overall?.requests === 0 && <p className="rounded-xl bg-surface-2 px-4 py-3 text-xs text-text-secondary">No timed requests in this window yet.</p>}
        {overall?.requests > 0 && <div className="grid grid-cols-2 gap-y-2 rounded-2xl bg-surface-2 p-2 md:grid-cols-4">
          <Stat label="TTFT p50" warning={overall.p50TtftMs>smooth.p50} value={fmtMs(overall.p50TtftMs)} hint={'Mean '+fmtMs(overall.avgTtftMs)} />
          <Stat label="TTFT p90" warning={overall.p90TtftMs>smooth.p90} value={fmtMs(overall.p90TtftMs)} hint={'p95 '+fmtMs(overall.p95TtftMs)} />
          <Stat label="Output speed" value={fmtTps(overall.p50OutputTps)} hint="Median after first token" />
          <Stat label="Cached input" value={fmtPct(overall.avgCacheRatio)} hint={'Median context '+fmtTokens(overall.p50InputTokens)} />
        </div>}
        {live && <dl className="grid grid-cols-2 gap-3 text-xs tabular-nums text-text-secondary md:grid-cols-4">
          {[['Running',live.running],['Queued',live.waiting],['Attempt errors',fmtPct(live.errorRate)],['Account retries',fmtPct(live.fallbackRate)]].map(([label,value])=>(
            <div key={label} className="flex flex-wrap items-center gap-x-2 sm:px-2"><dt>{label}</dt><dd className="text-sm font-semibold text-text-primary">{value}</dd></div>
          ))}
        </dl>}
        {data && <p className="text-right text-[11px] tabular-nums text-text-muted">Updated {new Date(data.updated).toLocaleTimeString()}</p>}
      </Card>
      <SegmentedControl options={sections} value={section} onChange={setSection} size="sm" ariaLabel="Speed sections" className="speed-sections max-w-full self-start"/>
      {section==='Overview' && data && <OverviewStatus data={data}/>}
      {section==='Overview' && data && <details {...disclosure('performance')} className="lg-surface rounded-[18px] px-4 py-1 text-xs text-text-secondary open:pb-4">
          <summary className="cursor-pointer py-2 font-medium text-text-primary">Performance details</summary>
        {data.resources && <div className="flex flex-wrap gap-x-5 gap-y-2 py-2 tabular-nums">
          <span title="Timer delay sampled every 250 ms while Speed is active">Event loop (60s) {data.resources.loop?.samples
            ? `P50 ${data.resources.loop.p50.toFixed(1)} · P95 ${data.resources.loop.p95.toFixed(1)} · Max ${data.resources.loop.max.toFixed(1)} ms (${data.resources.loop.samples} samples)`
            : 'Collecting samples…'}</span>
          <span>HTTP connections {data.resources.connections ?? '—'}</span>
          {live && <span>{live.attempts} chat attempts since {new Date(live.since).toLocaleString()}</span>}
          {overall?.requests>0 && <span>{overall.requests} requests · {overall.streamed} streamed</span>}
        </div>}
        {data.cacheSavings && <div className="py-2">
          <h3 className="mb-2 font-semibold text-text-primary">Cache savings</h3>
          <div className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
            <span>Cached input: {data.cacheSavings.cached.toLocaleString()} tokens</span>
            <span>Estimated read savings {data.cacheSavings.usd == null ? '—' : `$${data.cacheSavings.usd.toFixed(4)}`}</span>
            <span>Pricing coverage {fmtPct(data.cacheSavings.cached ? data.cacheSavings.priced/data.cacheSavings.cached : null)} of cached tokens in timed samples</span>
          </div>
        </div>}
        {overall?.p50UpstreamMs != null && <div className="py-2 text-xs text-text-secondary">
          <h3 className="mb-2 font-semibold text-text-primary">Stream timing · median per stage</h3>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Routing incl. retries",overall.p50RouteMs],["Preparation",overall.p50PrepareMs],["Upstream executor",overall.p50UpstreamMs],["Headers to text",overall.p50AfterHeadersMs]].map(([label,ms]) => (
              <div key={label}><dt>{label}</dt><dd className="mt-1 text-sm font-semibold tabular-nums text-text-primary">{fmtMs(ms)}</dd></div>
            ))}
          </dl>
        </div>}

        </details>}
      {data && ((section==='Models' && !data.byModel?.length) || (section==='Accounts' && !data.byAccount?.length && !data.health?.length)) && <Card className="text-sm text-text-secondary">No {section.toLowerCase()} recorded in this window.</Card>}
      {section==='Models' && data?.byModel?.length > 0 && (
        <Card padding="none" className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 text-sm text-text-primary">
            <strong>By model</strong>
            <select className={field} aria-label="Sort models" value={modelSort} onChange={e=>{setModelSort(e.target.value);setLimits(old=>({...old,models:10}));}}>
              <option value="requests">Most requests</option>
              <option value="p50TtftMs">Lowest TTFT p50</option>
              <option value="p50OutputTps">Fastest output</option>
              <option value="avgCacheRatio">Highest cached input</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="speed-table w-full min-w-[760px] text-left text-xs">
              <thead className="bg-bg-subtle text-[11px] text-text-secondary">
                <tr>
                  <th className="px-4 py-2">Model</th>
                  <th className="px-3 py-2 text-right">Requests</th>
                  <th className="px-3 py-2 text-right">TTFT p50</th>
                  <th className="px-3 py-2 text-right">TTFT p90</th>
                  <th className="px-3 py-2 text-right">Total p50</th>
                  <th className="px-3 py-2 text-right">Output</th>
                  <th className="px-3 py-2 text-right">Context p50</th>
                  <th className="px-3 py-2 text-right">Cached input</th>
                  <th className="px-4 py-2">Rating</th>
                </tr>
              </thead>
              <tbody>
                {models.slice(0,limits.models).map((row) => (
                  <Fragment key={row.key}>
                    <tr
                      className="cursor-pointer border-t border-border/60 hover:bg-bg-hover"
                      onClick={() => setExpanded(expanded === row.key ? null : row.key)}
                    >
                      <td className="px-4 py-2 font-medium text-text-primary">
                        <button type="button" aria-expanded={expanded===row.key} title={row.key} className="flex items-center gap-2 text-left">
                          <span aria-hidden="true" className="material-symbols-outlined text-text-muted" style={{fontSize:16}}>{expanded === row.key ? "expand_more" : "chevron_right"}</span>
                          <ProviderIcon providerId={row.provider} size={18} alt="" className="shrink-0 rounded" fallbackText={row.provider.slice(0,2).toUpperCase()}/>
                          <span className="min-w-0"><span className="block">{row.model}</span><span className="block text-[11px] font-normal text-text-secondary">{providerName(row.provider)}</span></span>
                        </button>
                      </td>
                      <td data-label="Requests" className="px-3 py-2 text-right tabular-nums">{row.requests}</td>
                      <td data-label="TTFT p50" className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p50TtftMs)}</td>
                      <td data-label="TTFT p90" className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p90TtftMs)}</td>
                      <td data-label="Total p50" className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p50TotalMs)}</td>
                      <td data-label="Output" className="px-3 py-2 text-right tabular-nums">{fmtTps(row.p50OutputTps)}</td>
                      <td data-label="Context p50" className="px-3 py-2 text-right tabular-nums">{fmtTokens(row.p50InputTokens)}</td>
                      <td data-label="Cached input" className="px-3 py-2 text-right tabular-nums">{fmtPct(row.avgCacheRatio)}</td>
                      <td data-label="Rating" className="px-4 py-2"><RatingBadge rating={row.rating} /></td>
                    </tr>
                    {expanded === row.key && (
                      <tr className="speed-expanded border-t border-border/40 bg-bg-subtle">
                        <td colSpan={9} className="px-4 py-3">
                          <div className="grid gap-4 md:grid-cols-2">
                            <div>
                              <p className="mb-2 text-xs font-semibold text-text-secondary">Last {row.recent.length} requests (TTFT)</p>
                              <RecentBars recent={row.recent} />
                            </div>
                            <div>
                              <p className="mb-2 text-xs font-semibold text-text-secondary">TTFT by context size</p>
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
          {more('models',data.byModel)}
        </Card>
      )}

      <div hidden={section!=='History'}><CodexHistory active={section==='History'} revision={revision}/></div>
      {section==='Accounts' && !!(data?.byAccount?.length || data?.health?.length) && <div className="flex flex-wrap items-center gap-2 text-sm">
        <input type="search" className={`${field} flex-1 basis-48`} aria-label="Search accounts" placeholder="Search by name or email" value={accountQuery} onChange={e=>{setAccountQuery(e.target.value);resetAccounts();}}/>
        <label className="flex min-h-10 items-center gap-2"><input className="size-4 accent-primary" type="checkbox" checked={slowOnly} onChange={e=>{setSlowOnly(e.target.checked);resetAccounts();}}/>Slow or flagged</label>
        {(accountQuery || slowOnly) && <button type="button" className="min-h-10 px-2 text-text-secondary" onClick={()=>{setAccountQuery('');setSlowOnly(false);resetAccounts();}}>Clear</button>}
        {!accounts.length && !health.length && <p role="status" className="w-full text-text-secondary">No matching accounts.</p>}
      </div>}
      {section==='Accounts' && health.length>0 && <Card padding="none" className="min-w-0 overflow-hidden">
        <div className="border-b border-border px-4 py-3">
          <h3 className="text-sm font-semibold text-text-primary">Account reliability</h3>
          <p className="mt-1 text-xs text-text-secondary">Last 15 minutes on this worker, up to 100 account and model pairs. Scores use errors, first text speed, variability and quota. A dash means insufficient data.</p>
        </div>
        <div className="overflow-x-auto"><table className="speed-table w-full min-w-[640px] text-left text-xs tabular-nums">
          <thead className="bg-bg-subtle text-text-secondary"><tr>{['Account','Model','Score / 100','Active / limit','Est. depletion'].map((title,i)=><th key={title} scope="col" className={`px-4 py-2 ${i>1?'text-right':''}`}>{title}</th>)}</tr></thead>
          <tbody className="divide-y divide-border text-text-primary">{health.slice(0,limits.reliability).map((row,i)=><tr key={i}>
            <td className="max-w-[220px] truncate px-4 py-2 font-medium" title={row.account}>{row.account}</td><td data-label="Model" className="px-4 py-2">{row.model}<span className="block text-[11px] text-text-secondary">{providerName(row.provider)}</span></td>
            <td data-label="Score / 100" className="px-4 py-2 text-right">{row.score ?? '—'}</td><td data-label="Active / limit" className="px-4 py-2 text-right">{row.active} / {row.limit ?? '∞'}</td>
            <td data-label="Est. depletion" className="px-4 py-2 text-right">{row.minutes==null?'—':`${row.minutes} min`}</td>
          </tr>)}</tbody>
        </table></div>
        {more('reliability',health)}
      </Card>}
      {section==='Overview' && data?.pools === null && <p className="text-sm text-text-secondary">Quota data unavailable. Retrying in one minute.</p>}
      {section==='Overview' && data?.pools?.length > 0 && (
        <Card padding="none" className="min-w-0 overflow-hidden">
          <div className="border-b border-border px-4 py-3">
            <h3 className="text-sm font-semibold text-text-primary">Quota by provider</h3>
            <p className="mt-1 text-xs text-text-secondary">Average quota left across each provider&apos;s active accounts.</p>
          </div>
          <div className="divide-y divide-border">
            {visible.slice(0,limits.providers).map(pool => <details key={pool.provider} {...disclosure('pool:'+pool.provider)} className="group px-4 text-xs tabular-nums text-text-secondary">
              <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_1.25rem] items-center gap-x-6 gap-y-2 py-3 lg:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)_3.5rem_5.5rem_1.25rem] [&::-webkit-details-marker]:hidden">
                <span className="flex min-w-0 items-center gap-2">
                  <ProviderIcon providerId={pool.provider} size={20} alt="" className="shrink-0 rounded" fallbackText={pool.provider.slice(0,2).toUpperCase()}/>
                  <span className="min-w-0">
                    <strong className="block text-sm font-semibold text-text-main [overflow-wrap:anywhere]">{providerName(pool.provider)}</strong>
                    {pool.rank===0 && <span className="block font-medium text-amber-800 dark:text-amber-300">{pool.emptySoon>0?'Low forecast':'Slow'}</span>}
                  </span>
                </span>
                {pool.windows.length ? pool.windows.slice(0,2).map(w=><PoolWindow key={w.key} provider={pool.provider} quota={w}/>) : <span className="col-span-full lg:col-span-2">No fresh quota samples.</span>}
                {pool.windows.length===1 && <span aria-hidden="true" className="hidden lg:block"/>}
                <span className="col-span-full empty:hidden lg:col-span-1 lg:empty:block">{pool.windows.length>2 && `+${pool.windows.length-2} more`}</span>
                <span className="col-start-2 row-start-1 text-right lg:col-auto lg:row-auto" title="Accounts with a fresh quota reading / active accounts">{pool.measured}/{pool.enabled} {pool.enabled===1?'account':'accounts'}</span>
                <span aria-hidden="true" className="material-symbols-outlined col-start-3 row-start-1 text-text-muted transition-transform group-open:rotate-180 lg:col-auto lg:row-auto" style={{fontSize:18}}>expand_more</span>
              </summary>
              <div className="space-y-2 pb-3">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span>Reset within 30 min with quota to spare: {pool.resetSoon}</span>
                <span>First estimated depletion: {pool.forecastMinutes == null ? '—' : `${pool.forecastMinutes} min`}</span>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {pool.windows.map(w=><span key={w.key} title={`Average of ${w.count} ${w.count===1?'account':'accounts'}`} className="[overflow-wrap:anywhere]">{windowLabel(w.key, pool.provider)} <strong className="text-text-primary">{fmtPct(w.remaining/100)}</strong> left</span>)}
              </div>
              {(pool.emptySoon > 0 || pool.slow > 0) && <div className="flex flex-wrap gap-x-4 font-medium text-amber-800 dark:text-amber-300">
                {pool.emptySoon > 0 && <span>May run out within 1 hour: {pool.emptySoon}</span>}
                {pool.slow > 0 && <span>Accounts with median first text ≥ 10 s: {pool.slow}</span>}
              </div>}
              </div>
            </details>)}
          </div>
          {more('providers',visible)}
          {missing.length>0 && <details {...disclosure('missingQuota')} className="border-t border-border px-4 text-xs text-text-muted">
            <summary className="cursor-pointer py-3 font-medium">No fresh quota data ({missing.length} {missing.length===1?'provider':'providers'})</summary>
            <ul className="divide-y divide-border pb-2">
              {missing.map(pool=><li key={pool.provider} className="flex justify-between gap-2 py-2">
                <span className="text-text-main [overflow-wrap:anywhere]">{providerName(pool.provider)}</span>
                <span className="shrink-0 tabular-nums">0/{pool.enabled} {pool.enabled===1?'account':'accounts'}</span>
              </li>)}
            </ul>
          </details>}
        </Card>
      )}
      {section==='Sessions' && data?.sessions && (
        <Card padding="none" className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <SpeedHeading icon="push_pin" title={'Pinned sessions · '+data.sessions.length}>
              Pins expire after 6 hours of inactivity. Switches and cached input cover the entire session. Drops are changes from ≥80% to below 50% with at least 4,096 input tokens. Observed changes may be unrelated.
            </SpeedHeading>
            <select className={field} aria-label="Filter sessions" value={sessionFilter} onChange={e=>{setSessionFilter(e.target.value);setLimits(old=>({...old,sessions:10}));}}>
              <option value="all">All sessions</option><option value="switches">Account switches</option><option value="cacheDrops">Cache drops</option>
            </select>
            {!sessions.length && <p role="status" className="w-full text-xs text-text-secondary">{data.sessions.length?'No matching sessions.':'No active pins with a stable session ID.'}</p>}
          </div>
          {sessions.slice(0,limits.sessions).map(pin=>(
            <details key={pin.session} {...disclosure('session:'+pin.session)} className="group border-t border-border text-xs tabular-nums open:bg-surface-2">
              <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 py-3 hover:bg-surface-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_1fr_1fr_auto] [&::-webkit-details-marker]:hidden">
                <span className="flex min-w-0 items-center gap-2 font-semibold">
                  {appIcons.has(pin.clientApp) ? <ProviderIcon providerId={appIcons.get(pin.clientApp)} size={18} alt="" className="shrink-0 rounded"/> : <span aria-hidden="true" className="material-symbols-outlined text-primary" style={{fontSize:18}}>apps</span>}
                  <span className="min-w-0"><span className="block truncate">{pin.clientApp || 'Unknown app'}</span><span className="block truncate font-mono text-[11px] font-normal text-text-secondary">{pin.session}</span></span>
                </span>
                <span className="col-span-2 row-start-2 truncate text-text-secondary md:col-span-1 md:row-auto" title={pin.account}>{pin.account}</span>
                <span className="col-span-2 flex flex-wrap justify-between gap-2 md:contents">
                  <span className={pin.switches?'text-amber-800 dark:text-amber-300':'text-text-secondary'}>{pin.switches===0?'No account switches':`${pin.switches} account ${pin.switches===1?'switch':'switches'}`}</span>
                  <span>{pin.cacheRatio==null?'No cache data yet':`${fmtPct(pin.cacheRatio)} cached`}{pin.cacheDrops>0 && <span className="ml-2 text-amber-800 dark:text-amber-300">{pin.cacheDrops} {pin.cacheDrops===1?'drop':'drops'}</span>}</span>
                </span>
                <span aria-hidden="true" className="material-symbols-outlined col-start-2 row-start-1 justify-self-end group-open:rotate-180 md:col-auto md:row-auto" style={{fontSize:18}}>expand_more</span>
              </summary>
              <div className="flex flex-wrap gap-x-5 gap-y-2 px-4 pb-4 text-text-secondary [overflow-wrap:anywhere]">
                <span>{providerName(pin.provider)}</span>
                <span>Last routed: {new Date(pin.updated).toLocaleString()}</span><span>Latest request: {pin.lastCache==null?'—':`${fmtPct(pin.lastCache)} cached`}</span>
                {pin.cacheDrops>0 && <span>Changed at last drop: {pin.changes?.join(', ') || 'nothing tracked'}</span>}
              </div>
            </details>
          ))}
          {more('sessions',sessions)}
        </Card>
      )}

      {section==='Accounts' && accounts.length > 0 && (
        <Card padding="none" className="min-w-0 overflow-hidden">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">By account
            <p className="mt-1 text-xs font-normal text-text-secondary">Flagged when median TTFT reaches 3s and twice the model median, with at least 5 samples each for the account and other accounts combined.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="speed-table w-full min-w-[640px] text-left text-xs">
              <thead className="bg-bg-subtle text-[11px] text-text-secondary">
                <tr>
                  <th className="px-4 py-2">Account</th>
                  <th className="px-3 py-2">Provider</th>
                  <th className="px-3 py-2 text-right">Requests</th>
                  <th className="px-3 py-2 text-right">TTFT p50</th>
                  <th className="px-3 py-2 text-right">TTFT p90</th>
                  <th className="px-3 py-2 text-right">Output</th>
                  <th className="px-3 py-2 text-right">Context p50</th>
                  <th className="px-4 py-2">Rating</th>
                </tr>
              </thead>
              <tbody>
                {accounts.slice(0,limits.accounts).map((row) => (
                  <tr key={row.connectionId} className="border-t border-border/60">
                    <td className="max-w-[240px] truncate px-4 py-2 font-medium text-text-primary" title={row.name}>{row.name}
                      {row.slowModels?.length > 0 && <span className="block whitespace-normal break-words text-amber-800 dark:text-amber-300">Slower on {row.slowModels.map(key=>key.slice(key.indexOf('/')+1)).join(', ')}</span>}
                    </td>
                    <td data-label="Provider" className="px-3 py-2 text-text-secondary"><span className="flex items-center gap-2"><ProviderIcon providerId={row.provider} size={18} alt="" className="shrink-0 rounded" fallbackText={row.provider.slice(0,2).toUpperCase()}/>{providerName(row.provider)}</span></td>
                    <td data-label="Requests" className="px-3 py-2 text-right tabular-nums">{row.requests}</td>
                    <td data-label="TTFT p50" className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p50TtftMs)}</td>
                    <td data-label="TTFT p90" className="px-3 py-2 text-right tabular-nums">{fmtMs(row.p90TtftMs)}</td>
                    <td data-label="Output" className="px-3 py-2 text-right tabular-nums">{fmtTps(row.p50OutputTps)}</td>
                    <td data-label="Context p50" className="px-3 py-2 text-right tabular-nums">{fmtTokens(row.p50InputTokens)}</td>
                    <td data-label="Rating" className="px-4 py-2"><RatingBadge rating={row.rating} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {more('accounts',accounts)}
        </Card>
      )}
    </div>
  );
}
