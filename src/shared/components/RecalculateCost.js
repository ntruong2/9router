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
  const done=!!report?.backup;
  function close() {
    if(busy) return;
    setPassword('');setOpen(false);setReport(null);setError('');
  }
  async function run(apply=false) {
    setBusy(true);setError('');setOpen(true);
    if(!apply) setReport(null);
    try {
      const res=await fetch('/api/usage/recalculate',{method:'POST',headers:{'Content-Type':'application/json','X-Usage-Preview':'1'},
        body:JSON.stringify(apply?{action:'apply',period,preview:report.preview,password}:{action:'preview',period})});
      const result=await res.json();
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
    <Button variant="outline" size="sm" onClick={()=>run()}>Recalculate Cost</Button>
    <Modal isOpen={open} onClose={close} title="Recalculate Cost" className="!bg-surface">
      <div className="space-y-4 text-sm text-text-main">
        <p className="text-text-muted">{period} · All accounts. Existing charges stay unchanged. Missing costs use current rates. A verified backup is required before any update.</p>
        {busy && <p role="status">{report?'Backing up and applying changes…':'Checking request history…'}</p>}
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        {report && <>
          <p className="font-semibold tabular-nums">{done?'Applied':'Preview'} · +{money(report.delta)}</p>
          <p>{report.splits} cost breakdowns · {report.adjustments} missing charges · {report.skipped} skipped</p>
          {report.more && <p>Up to 5,000 updates per batch. Preview again to check the rest.</p>}
          <div className="max-h-44 overflow-y-auto divide-y divide-border text-xs">
            {report.models.map(m=><div key={m.name} className="py-2 [overflow-wrap:anywhere]"><strong>{m.name}</strong> · +{money(m.delta)}<br/>{m.splits} splits · {m.adjustments} charges · {m.skipped} skipped</div>)}
          </div>
          {report.skipped>0 && <p className="text-text-muted">Skipped requests lack reliable pricing or token details, or do not match the recorded charge.</p>}
          {done && <p role="status">Backup verified: {report.backup}</p>}
          {!done && report.splits+report.adjustments>0 && <label className="block">Dashboard password<input type="password" autoComplete="current-password" className="lg-inset mt-1 h-10 w-full rounded-xl px-3" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>}
        </>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={close}>{done?'Done':'Cancel'}</Button>
          {!report && !busy && <Button onClick={()=>run()}>Retry preview</Button>}
          {report && !done && report.splits+report.adjustments>0 && <Button disabled={busy||!password} onClick={()=>run(true)}>Back up & apply</Button>}
        </div>
      </div>
    </Modal>
  </>;
}
