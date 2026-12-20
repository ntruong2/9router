import { useEffect, useRef, useState } from 'react';
import { routingPatch } from './routingPatch';

const control='h-11 min-w-0 rounded-xl border border-border bg-transparent px-3 text-base text-text-primary';
const row='flex min-h-12 items-center justify-between gap-3 text-sm';
const heading='mb-1 text-xs font-semibold uppercase tracking-wide text-text-secondary';

export default function RoutingSettings({provider,label,initial,sortOptions,hasReset,onSave,onClose}) {
  const dialog=useRef(null);
  const [draft,setDraft]=useState(initial);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState(false);
  const set=(key,value)=>setDraft(d=>({...d,[key]:value}));
  useEffect(()=>{
    const node=dialog.current;
    node.showModal();
    return ()=>node.close();
  },[]);

  async function save(e) {
    e.preventDefault();
    const patch=routingPatch(provider,initial,draft);
    setSaving(true);
    setError(false);
    try {
      if (Object.keys(patch).length) {
        const response=await fetch('/api/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)});
        if (!response.ok) throw new Error();
      }
      onSave(draft);
    } catch { setError(true); setSaving(false); }
  }
  function toggle(key,title,disabled=false) {
    return <label className={`${row} ${disabled?'opacity-50':''}`}>{title}
      <input className="size-5 accent-primary" type="checkbox" checked={!!draft[key]} disabled={disabled} onChange={e=>set(key,e.target.checked)} />
    </label>;
  }
  function number(key,title,max,scale=1) {
    const value=draft[key];
    const placeholder=key==='sessionMaxConcurrent' && value===undefined && draft.adaptiveConcurrency?'2':'∞';
    return <label className={row}>{title}
      <input type="number" inputMode="numeric" min={1} max={max} required={scale!==1} className={`${control} w-24 text-center tabular-nums`}
        value={value==null?'':value/scale} placeholder={placeholder} onChange={e=>set(key,e.target.value===''?null:Number(e.target.value)*scale)} />
    </label>;
  }
  return <dialog ref={dialog} aria-labelledby="routing-title" onCancel={e=>{e.preventDefault();if(!saving)onClose();}}
    className="fixed inset-x-0 bottom-0 top-auto mx-auto mb-0 w-full max-w-lg rounded-t-3xl border border-border bg-surface p-0 text-text-primary shadow-xl backdrop:bg-black/40 sm:inset-y-0 sm:my-auto sm:rounded-2xl"
    style={{maxHeight:'92dvh',maxWidth:'min(100%,32rem)'}}>
    <form onSubmit={save} className="flex max-h-[92dvh] flex-col">
      <header className="flex items-center justify-between border-b border-border px-5 py-3">
        <div><h2 id="routing-title" className="text-base font-semibold">Routing settings</h2><p className="text-xs text-text-secondary">{label}</p></div>
        <button type="button" aria-label="Close settings" className="material-symbols-outlined size-11 rounded-full hover:bg-bg-subtle" disabled={saving} onClick={onClose}>close</button>
      </header>
      <fieldset disabled={saving} className="min-h-0 min-w-0 space-y-5 overflow-y-auto overscroll-contain px-5 py-4">
        {provider!=='all'?<section>
          <h3 className={heading}>Session pin</h3>
          <div role="group" aria-label="Session pin" className="grid grid-cols-3 gap-1 rounded-xl bg-bg-subtle p-1">
            {[[false,'Off'],['opencode','OpenCode'],[true,'All apps']].map(([value,name])=><button key={name} type="button" aria-pressed={draft.sessionPin===value}
              onClick={()=>set('sessionPin',value)} className="min-h-11 rounded-lg text-sm font-medium hover:bg-primary/5 aria-pressed:bg-primary aria-pressed:text-white">{name}</button>)}
          </div>
          <p className="mt-2 text-xs text-text-secondary">{draft.sessionPin===false?'Route each request normally.':draft.sessionPin===true?'Keep each app’s conversation on one account when it sends a session ID.':'Only conversations with an OpenCode session header stay on one account.'}</p>
          {toggle('groupSessions','Group sessions',draft.sessionPin===false)}
          {toggle('adaptiveConcurrency','Adaptive limit')}
          {number('sessionMaxConcurrent','Max requests per account',32)}
          {number('imageMaxConcurrent','Max images per account',8)}
          <p className="mt-1 text-xs text-text-secondary">Clear a limit for unlimited (∞). Adaptive starts at 2 if no request limit has been set.</p>
        </section>:<p className="text-sm">Select one provider to configure session pinning and account limits.</p>}
        <section className="border-t border-border pt-4">
          <h3 className={heading}>All providers</h3>
          {toggle('smartQuotaUse','Smart Use')}
          {toggle('smartQuotaForecast','Quota forecast')}
          {toggle('smartQuotaAlerts','Quota alerts')}
          {toggle('smartQuotaBackgroundRefresh','Background quota refresh')}
          {number('imageQueueTimeoutMs','Image queue wait (seconds)',300,1000)}
        </section>
        <section className="border-t border-border pt-4">
          <h3 className={heading}>This browser</h3>
          <label className={row}>Sort by<select className={`${control} max-w-[70%]`} value={draft.quotaSortMode} onChange={e=>set('quotaSortMode',e.target.value)}>
            {sortOptions.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
          </select></label>
          {toggle('expiringFirst','Earliest reset first',!hasReset&&!draft.expiringFirst)}
          {toggle('autoRefresh','Auto-refresh')}
        </section>
      </fieldset>
      <footer className="border-t border-border px-5 pt-3" style={{paddingBottom:'max(1rem,env(safe-area-inset-bottom))'}}>
        {error && <p role="alert" className="mb-2 text-sm text-red-600">Could not save settings. Try again.</p>}
        <div className="flex gap-3"><button type="button" className={control} disabled={saving} onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving} className="min-h-11 flex-1 rounded-xl bg-primary px-3 text-sm font-semibold text-white disabled:opacity-60">{saving?'Saving…':'Save changes'}</button></div>
      </footer>
    </form>
  </dialog>;
}
