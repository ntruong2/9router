"use client";

import { useEffect, useState } from 'react';
import Card from '@/shared/components/Card';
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

export default function CodexHistory() {
  const [period,setPeriod]=useState('24h');
  const [view,setView]=useState('events');
  const [page,setPage]=useState(0);
  const [data,setData]=useState(null);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const query=`period=${period}&view=${view==='hours'?'events':view}&page=${view==='hours'?0:page}`;
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try {
        const response=await fetch(`/api/usage/codex-history?${query}`,{signal:controller.signal});
        if (!response.ok) throw new Error();
        const result=await response.json();
        if (!controller.signal.aborted) { setData({...result,query}); setError(false); }
      } catch { if (!controller.signal.aborted) setError(true); }
    }
    load();
    const timer=setInterval(()=>{if (!document.hidden) load();},60000);
    return ()=>{controller.abort(); clearInterval(timer);};
  },[query,retry]);
  const ready=data?.query===query;
  const rows=!ready?[]:view==='hours'?data.hours.slice(page*50,(page+1)*50):data.rows;
  const more=ready && (view==='hours'?data.hours.length>(page+1)*50:data.more);
  return <Card className="min-w-0 overflow-hidden p-4 text-xs text-text-primary sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-sm font-semibold">Codex history & forecast</h3>
      <SegmentedControl options={periods} size="sm" value={period} onChange={v=>{setPeriod(v);setPage(0);}} />
    </div>
    {error ? <p role="alert" className="mt-3">Could not load history. <button className={button} onClick={()=>{setError(false);setRetry(n=>n+1);}}>Retry</button></p>
      : !ready ? <p role="status" className="mt-3">Loading history…</p> : <>
      <p className="my-3 text-text-secondary">{data.hours.length?`Recorded from the hour of ${time(data.hours.at(-1).hour)}. `:'Waiting for the first observation. '}Usage sums percentage points (pp) across accounts. Forecasts cover the next 24 hours, before each reset.</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-right tabular-nums">
        <thead className="text-text-secondary"><tr>{['Window','Used','Resets','Covered / active','Empty','At risk','Earliest depletion'].map((label,i)=><th className={`py-2 ${i?'pl-3':'text-left'}`} scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{Object.entries(data.forecast).map(([key,f])=>{
          const history=data.hours.filter(h=>h.bucket===key);
          const usage=history.filter(h=>h.used!=null);
          return <tr className="border-t border-border" key={key}>
            <th className="py-2 text-left font-medium" scope="row">{names[key]}</th>
            <td>{points(usage.length?usage.reduce((sum,h)=>sum+h.used,0):null)}</td>
            <td>{history.length?history.reduce((sum,h)=>sum+h.resets,0):'—'}</td>
            <td>{f.covered} / {f.enabled}</td><td>{f.empty}</td>
            <td className={f.atRisk?'font-semibold text-amber-700 dark:text-amber-300':''}>{f.covered?f.atRisk:'—'}</td><td>{time(f.earliest)}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <SegmentedControl options={views} size="sm" value={view} onChange={v=>{setView(v);setPage(0);}} />
        <span className="text-text-secondary">7 days of detail · 30 days of hourly totals</span>
      </div>
      {view==='events' && <p className="mt-2 text-text-secondary">Changes seen alongside a cache drop may be unrelated.</p>}
      <ol className="mt-2 max-h-80 divide-y divide-border overflow-auto tabular-nums" key={`${view}-${page}-${period}`}>
        {rows.map((row,i)=>{
          const [date,who,what]=describe(row,view);
          return <li key={i} className="grid gap-1 py-2 sm:grid-cols-[9rem_12rem_minmax(0,1fr)] sm:gap-3">
            <span className="text-text-secondary">{date}</span><span className="break-all font-medium">{who}</span><span className="break-words">{what}</span>
          </li>;
        })}
      </ol>
      {!rows.length && <p className="py-3 text-text-secondary">No {view==='hours'?'hourly totals':view} recorded for this range.</p>}
      {(more || page>0) && <div className="mt-2 flex items-center justify-end gap-3">
        <button className={button} disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
        Page {page+1}<button className={button} disabled={!more} onClick={()=>setPage(page+1)}>Next</button>
      </div>}
    </>}
  </Card>;
}
