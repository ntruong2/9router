"use client";

import { useEffect, useState } from 'react';
import Card from '@/shared/components/Card';
import SpeedHeading from './SpeedHeading';
import MoreRows from './MoreRows';
import { SegmentedControl } from '@/shared/components';

const periods=['24h','7d','30d'].map(value=>({value,label:value}));
const views=[{value:'events',label:'Events'},{value:'samples',label:'Samples'},{value:'hours',label:'Hourly'}];
const names={session:'5 hours',weekly:'Weekly',events:'Events'};
const time=at=>at ? new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';
const pct=value=>`${(100*value).toFixed(1)}%`;
const points=value=>value==null?'—':`${value.toFixed(1)} pp`;
const button='rounded-lg border border-border px-3 py-2 hover:bg-bg-subtle disabled:opacity-40';

function describe(row,view) {
  if (view==='hours') return [time(row.hour),names[row.bucket],row.bucket==='events'
    ? `${row.switches} switches · ${row.drops} cache drops`
    : `${points(row.used)} used · ${row.resets} resets · ${row.samples} samples`];
  if (view==='samples') return [time(row.at),row.account,
    `${names[row.bucket]} · ${row.remaining.toFixed(1)}% left · ${row.resets?'Reset observed · ':''}Next reset: ${time(row.deadline)}`];
  const changes=[...(row.changes||[]),...(row.compact?['compact']:[])];
  const reason=row.reason==='HTTP 429' ? `HTTP 429 · ${{quota:'Quota exhausted',rate:'Rate limited'}[row.limitKind]||'Unknown limit'}`
    : row.reason==='unknown'?'Unknown reason':row.reason;
  const details=[changes.length?'Observed: '+changes.join(', '):'No prefix change detected',
    row.gapMs!=null && `${(row.gapMs/1000).toFixed(1)}s between samples`,
    row.prefixDelta!=null && `System + tools: ${row.prefixDelta>0?'+':''}${row.prefixDelta} chars`].filter(Boolean);
  return [time(row.at),`Session ${row.session}`,row.kind==='switch'
    ? `${row.from} → ${row.to} · ${reason}`
    : `${row.account} · Cache ${pct(row.before)} → ${pct(row.after)} · ${details.join(' · ')}`];
}

export default function CodexHistory({active=true, revision=0}) {
  const [limit,setLimit]=useState(10);
  const [period,setPeriod]=useState('24h');
  const [view,setView]=useState('events');
  const [page,setPage]=useState(0);
  const [data,setData]=useState(null);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const query=`period=${period}&view=${view==='hours'?'events':view}&page=${view==='hours'?0:page}`;
  useEffect(()=>{
    if (!active) return;
    const controller=new AbortController();
    let pending=false;
    async function load(){
      if (pending || document.hidden) return;
      pending=true;
      try {
        const response=await fetch(`/api/usage/codex-history?${query}`,{signal:controller.signal});
        if (!response.ok) throw new Error();
        const result=await response.json();
        if (!controller.signal.aborted) { setData({...result,query,updated:Date.now()}); setError(false); }
      } catch { if (!controller.signal.aborted) setError(true); }
      finally { pending=false; }
    }
    load();
    const timer=setInterval(load,60000);
    document.addEventListener('visibilitychange',load);
    return ()=>{controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange',load);};
  },[active,query,retry,revision]);
  const ready=data?.query===query;
  const rows=!ready?[]:view==='hours'?data.hours.slice(page*50,(page+1)*50):data.rows;
  const more=ready && (view==='hours'?data.hours.length>(page+1)*50:data.more);
  return <Card className="min-w-0 overflow-hidden p-4 text-xs text-text-primary sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <SpeedHeading icon="monitoring" title="Codex history & forecast">
        Usage sums percentage points (pp) across accounts. Coverage counts active accounts with a forecast. Risk estimates cover the next 24 hours before each reset. Changes seen alongside a cache drop may be unrelated. Details are retained for 7 days and hourly totals for 30 days.
      </SpeedHeading>
      <div className="flex flex-wrap items-center gap-2 text-text-secondary">History period
        <SegmentedControl ariaLabel="History period" options={periods} size="sm" value={period} onChange={v=>{setPeriod(v);setPage(0);setLimit(10);}} />
      </div>
    </div>
    {error ? <p role="alert" className="mt-3">Could not load history. <button className={button} onClick={()=>{setError(false);setRetry(n=>n+1);}}>Retry</button></p>
      : !ready ? <p role="status" className="mt-3">Loading history…</p> : <>
      {!data.hours.length && !Object.values(data.forecast).some(f=>f.enabled) ? <p className="mt-3 text-text-secondary">Waiting for the first Codex quota sample.</p> :
      <div className="mt-4 grid gap-3 tabular-nums md:grid-cols-2">
        {Object.entries(data.forecast).map(([key,f])=>{
          const history=data.hours.filter(h=>h.bucket===key);
          const usage=history.filter(h=>h.used!=null);
          return <section key={key} className="min-w-0 space-y-3 rounded-2xl bg-surface-2 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{names[key]}</h3>
              <div className="flex gap-3">
                <span className={f.empty?'font-semibold text-red-700 dark:text-red-300':'text-text-secondary'}>Empty: {f.empty}</span>
                <span className={f.atRisk?'font-semibold text-amber-800 dark:text-amber-300':'text-text-secondary'}>At risk: {f.covered?f.atRisk:'—'}</span>
              </div>
            </div>
            <div className="text-text-secondary">
              <div className="flex flex-wrap justify-between gap-1"><span>Forecast coverage</span><span>{f.covered} / {f.enabled} active</span></div>
              {f.enabled>0 && <progress aria-label={`${names[key]} forecast coverage`} value={f.covered} max={f.enabled} className="mt-2 block h-1.5 w-full overflow-hidden rounded-full accent-primary [&::-webkit-progress-bar]:bg-surface-3 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary"/>}
            </div>
            <dl className="flex flex-wrap gap-x-5 gap-y-2">
              {[[`Used (${period})`,points(usage.length?usage.reduce((sum,h)=>sum+h.used,0):null)],['Resets',history.length?history.reduce((sum,h)=>sum+h.resets,0):'—'],['Earliest depletion',time(f.earliest)]].map(([label,value])=><div key={label}><dt className="text-text-secondary">{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}
            </dl>
          </section>;
        })}
      </div>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <SegmentedControl ariaLabel="History view" options={views} size="sm" value={view} onChange={v=>{setView(v);setPage(0);setLimit(10);}} />
        <span className="text-text-secondary">Updated {new Date(data.updated).toLocaleTimeString()}</span>
        {!!data.hours.length && <span className="text-text-secondary">Recorded since {time(data.hours.at(-1).hour)}</span>}
      </div>
      <ol className="mt-2 divide-y divide-border tabular-nums" key={`${view}-${page}-${period}`}>
        {rows.slice(0,limit).map((row,i)=>{
          const [date,who,what]=describe(row,view);
          return <li key={i} className="grid gap-1 py-2 sm:grid-cols-[9rem_12rem_minmax(0,1fr)] sm:gap-3">
            <span className="text-text-secondary">{date}</span><span className="break-all font-medium">{who}</span><span className="break-words">{what}</span>
          </li>;
        })}
      </ol>
      <MoreRows count={rows.length} limit={limit} onLimit={setLimit} label={view==='hours'?'hourly totals':view}/>
      {!rows.length && <p className="py-3 text-text-secondary">No {view==='hours'?'hourly totals':view} recorded for this range.</p>}
      {(more || page>0) && <div className="mt-2 flex items-center justify-end gap-3">
        <button className={button} disabled={!page} onClick={()=>{setPage(page-1);setLimit(10);}}>Previous</button>
        Page {page+1}<button className={button} disabled={!more} onClick={()=>{setPage(page+1);setLimit(10);}}>Next</button>
      </div>}
    </>}
  </Card>;
}
