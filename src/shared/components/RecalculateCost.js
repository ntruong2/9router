"use client";

import {useState} from 'react';
import Button from './Button';
import Modal from './Modal';

const money=value=>`$${value.toFixed(6)}`;

export default function RecalculateCost({period,onApplied}) {
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [report,setReport]=useState(null);
  const [error,setError]=useState('');
  const [password,setPassword]=useState('');
  const [all,setAll]=useState(false);
  const [progress,setProgress]=useState(null);
  const done=!!report?.backup;
  function close() {
    if(busy) return;
    setPassword('');setOpen(false);setReport(null);setError('');
  }
  async function run(apply=false,full=all) {
    setAll(full);setProgress(null);
    setBusy(true);setError('');setOpen(true);
    if(!apply) setReport(null);
    try {
      const body=JSON.stringify({action:apply?'apply':'preview',period,all:full,...(apply && {preview:report.preview,password})});
      setPassword('');
      const res=await fetch('/api/usage/recalculate',{method:'POST',headers:{'Content-Type':'application/json','X-Usage-Preview':'1'},body});
      let result;
      if(res.ok && apply && full) {
        const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer='';
        while(true) {
          const chunk=await reader.read();
          if(chunk.done) break;
          const lines=(buffer+chunk.value).split('\n');
          buffer=lines.pop();
          for(const line of lines) {
            const event=JSON.parse(line);
            if(event.error) {setReport(null);setError(event.error);onApplied();return;}
            if(event.report) result=event.report;
            else setProgress(event);
          }
        }
        if(!result?.verified) throw Error('Incomplete response');
      } else result=await res.json();
      if(!res.ok) {
        if(res.status!==403) setReport(null);
        setError(result.error);return;
      }
      setReport(result);
      if(apply) onApplied();
    } catch {setReport(null);setError('No response. Refresh usage and preview again.');}
    finally {setPassword('');setBusy(false);}
  }
  return <>
    <Button variant="outline" size="sm" onClick={()=>run(false,false)}>Recalculate Cost</Button>
    <Modal isOpen={open} onClose={close} title={all?'Recalculate All':'Recalculate Cost'} className="!bg-surface">
      <div className="space-y-4 text-sm text-text-main">
        <p className="text-text-muted">{period} · All accounts. Existing charges stay unchanged. Missing costs use current rates. A verified backup is required before any update.</p>
        {busy && <p role="status">{report?'Backing up and applying changes…':'Checking request history…'}</p>}
        {all && <p>{busy && report?'Keep this tab open. ':''}All eligible requests in this period · One backup. Each verified batch is saved separately.</p>}
        {progress && !done && <div role="status" className="space-y-1 tabular-nums">
          {report && <progress className="w-full accent-primary" value={progress.completed} max={report.splits+report.adjustments}/>}
          <p>{progress.completed.toLocaleString()} saved · +{money(progress.delta)}</p>
          <p>Backup: {progress.backup}</p>
        </div>}
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        {report && <>
          <p className="font-semibold tabular-nums">{done?'Applied':'Preview'} · +{money(report.delta)}</p>
          <p>{report.splits} cost breakdowns · {report.adjustments} missing charges · {report.skipped} skipped</p>
          {report.more && <div className="space-y-2"><p>This batch covers 5,000 updates. Preview the full period to apply all batches at once.</p>
            <Button variant="outline" size="sm" disabled={busy} onClick={()=>run(false,true)}>Recalculate All</Button></div>}
          <div className="max-h-44 overflow-y-auto divide-y divide-border text-xs">
            {report.models.map(m=><div key={m.name} className="py-2 [overflow-wrap:anywhere]"><strong>{m.name}</strong> · +{money(m.delta)}<br/>{m.splits} splits · {m.adjustments} charges · {m.skipped} skipped</div>)}
          </div>
          {report.skipped>0 && <p className="text-text-muted">Skipped requests lack reliable pricing or token details, or do not match the recorded charge.</p>}
          {done && <p role="status">Backup verified: {report.backup}<br/>Request and daily totals verified.</p>}
          {!done && report.splits+report.adjustments>0 && <label className="block">Dashboard password<input type="password" autoComplete="current-password" className="lg-inset mt-1 h-10 w-full rounded-xl px-3" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>}
        </>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={close}>{done?'Done':'Cancel'}</Button>
          {!report && !busy && <Button onClick={()=>run()}>Retry preview</Button>}
          {report && !done && report.splits+report.adjustments>0 && <Button disabled={busy||!password} onClick={()=>run(true)}>{all?'Back up & apply all':'Back up & apply'}</Button>}
        </div>
      </div>
    </Modal>
  </>;
}
