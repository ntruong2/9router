"use client";

import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Card, Button } from '@/shared/components';
import { CONSOLE_LOG_CONFIG } from '@/shared/constants/config';
import { parseLine, selectLines, groupLines, formatLatency } from './consoleView';
import './console.css';

const colors = {
  Info:'text-text-muted', Request:'text-blue-700 dark:text-blue-400',
  Success:'text-green-700 dark:text-green-400', Warning:'text-amber-800 dark:text-amber-300',
  Error:'text-red-700 dark:text-red-400',
};
const endpoint='/api/translator/console-logs';

function highlight(text,term) {
  if(!term || !text) return text;
  const parts=[];
  const lower=text.toLowerCase();
  let start=0;
  for(let i=lower.indexOf(term);i!==-1;i=lower.indexOf(term,start)) {
    parts.push(text.slice(start,i),<mark key={i}>{text.slice(i,i+term.length)}</mark>);
    start=i+term.length;
  }
  return parts.length ? [...parts,text.slice(start)] : text;
}

export default function ConsoleLogClient() {
  const [connection,setConnection]=useState('Connecting');
  const [rows,setRows]=useState([]);
  const [paused,setPaused]=useState(false);
  const [pending,setPending]=useState(0);
  const [query,setQuery]=useState('');
  const [searchOpen,setSearchOpen]=useState(false);
  const searchInput=useRef(null);
  const searchButton=useRef(null);
  const restoreSearchFocus=useRef(false);
  useLayoutEffect(()=>{
    if(searchOpen) searchInput.current.focus();
    else if(restoreSearchFocus.current) searchButton.current.focus();
    restoreSearchFocus.current=false;
  },[searchOpen]);
  function closeSearch() {
    restoreSearchFocus.current=true;
    setSearchOpen(false);
  }
  const [level,setLevel]=useState('All');
  const [selected,setSelected]=useState(null);
  const [fullscreen,setFullscreen]=useState(false);
  const menu=useRef(null);
  const [notice,setNotice]=useState('');
  const [clearing,setClearing]=useState(false);
  const logRef=useRef(null);
  const buffer=useRef([]);
  const frozen=useRef(false);
  const visible=selectLines(rows,query,level);
  const errors=selectLines(rows,query,'Error').length;
  const term=query.trim().toLowerCase();

  useEffect(()=>{
    const sync=()=>setFullscreen(document.fullscreenElement===logRef.current?.closest('.console-panel'));
    document.addEventListener('fullscreenchange',sync);
    return ()=>document.removeEventListener('fullscreenchange',sync);
  },[]);

  async function toggleScreen() {
    menu.current.open=false;
    try {
      if(fullscreen) await document.exitFullscreen();
      else await logRef.current.closest('.console-panel').requestFullscreen();
    } catch { setNotice('Fullscreen unavailable in this browser.'); }
  }

  useEffect(()=>{
    const es=new EventSource(`${endpoint}/stream`);
    let id=0;
    es.onopen=()=>setConnection('Live');
    es.onerror=()=>setConnection(es.readyState===2?'Offline':'Reconnecting');
    es.onmessage=event=>{
      const msg=JSON.parse(event.data);
      if(msg.type==='clear') {
        buffer.current=[];
        setRows([]);setPending(0);setSelected(null);
        return;
      }
      const lines=msg.type==='init'?msg.logs:msg.type==='line'?[msg.line]:msg.lines;
      if(!Array.isArray(lines)) return;
      const incoming=lines.map(raw=>({...parseLine(raw),id:++id}));
      const prev=buffer.current;
      buffer.current=(msg.type==='init'?incoming:prev.concat(incoming)).slice(-CONSOLE_LOG_CONFIG.maxLines);
      // Keep the exact reading position even when the live buffer rolls over.
      if(!frozen.current) setRows(buffer.current);
      else if(msg.type==='init') {
        const last=buffer.current.map(row=>row.raw).lastIndexOf(prev.at(-1)?.raw);
        setPending(n=>n+buffer.current.length-last-1);
      } else setPending(n=>n+incoming.length);
    };
    return ()=>es.close();
  },[]);

  function follow() {
    frozen.current=false;
    setPaused(false);setPending(0);setRows(buffer.current);
    logRef.current.scrollTop=logRef.current.scrollHeight;
  }
  function onScroll({currentTarget:el}) {
    if(paused) return;
    if(el.scrollHeight-el.scrollTop-el.clientHeight>6) frozen.current=true;
    else if(frozen.current) follow();
  }
  useLayoutEffect(()=>{
    const el=logRef.current;
    if(!frozen.current) el.scrollTop=el.scrollHeight;
  },[rows,query,level]);
  useLayoutEffect(()=>{
    if(selected===null) return;
    const el=logRef.current;
    const entry=el.querySelector('[aria-expanded="true"]')?.parentElement;
    if(entry) {
      const box=entry.getBoundingClientRect(), view=el.getBoundingClientRect();
      el.scrollTop+=Math.max(0,Math.min(box.top-view.top,box.bottom-view.bottom));
    }
  },[selected]);
  useEffect(()=>{
    if(!notice) return;
    const timer=setTimeout(()=>setNotice(''),3000);
    return ()=>clearTimeout(timer);
  },[notice]);

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); setNotice('Copied'); }
    catch { setNotice('Clipboard unavailable. Select the text to copy.'); }
  }
  async function clear() {
    if(!window.confirm('Clear all console logs for everyone, including filtered-out lines?')) return;
    setClearing(true);
    try {
      const res=await fetch(endpoint,{method:'DELETE'});
      if(!res.ok) throw new Error();
      // The clear event resets all connected consoles in stream order.
    } catch { setNotice('Could not clear logs. Try again.'); }
    finally { setClearing(false); }
  }

  return <>
    <Card padding="none" className="console-panel min-w-0 overflow-hidden">
      <div className="console-tools text-sm" data-search={searchOpen}>
        <div className="console-stats text-xs tabular-nums text-text-muted">
          <span role="status" className="flex items-center gap-1 font-medium text-text-main"><span className={`size-2 shrink-0 rounded-full ${connection==='Live'?'bg-green-500':'bg-amber-500'}`}/><span className="truncate">{paused && connection==='Live'?'Paused':connection}</span></span>
          <span title={`${visible.length} of ${rows.length} lines`}>{visible.length}<span className="console-unit">{visible.length!==rows.length?`/${rows.length}`:''} logs</span></span>
          <button type="button" className={`rounded-full px-1 py-2 ${errors?colors.Error:''} ${level==='Error'?'bg-red-500/15':''}`} aria-pressed={level==='Error'} onClick={()=>setLevel(level==='Error'?'All':'Error')}>{errors} {errors===1?'error':'errors'}</button>
        </div>
        <button ref={searchButton} type="button" className="console-mobile" data-active={!!query.trim()} aria-label="Open search" aria-expanded={searchOpen} onClick={()=>setSearchOpen(true)}><span aria-hidden="true" className="material-symbols-outlined">search</span></button>
        <label className="console-search lg-inset flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full px-3">
          <span aria-hidden="true" className="material-symbols-outlined text-text-muted">search</span>
          <input ref={searchInput} type="search" aria-label="Search logs" placeholder="Search logs…" className="min-w-0 flex-1 bg-transparent text-base sm:text-sm" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(searchOpen && ['Escape','Enter'].includes(e.key)){e.preventDefault();closeSearch();}}}/>
        </label>
        {searchOpen && <button type="button" className="console-mobile" aria-label="Close search" onClick={closeSearch}>✕</button>}
        <div className="console-filter" data-active={level!=='All'} title={`Filter: ${level}`}>
        <svg className="console-mobile" aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 5h14M6 10h8M9 15h2"/></svg>
        <select aria-label="Log level" className="lg-inset h-10 min-w-0 rounded-full px-3" value={level} onChange={e=>setLevel(e.target.value)}>
          {['All','Request','Success','Warning','Error','Info'].map(value=><option key={value} value={value}>{value==='All'?'All levels':value}</option>)}
        </select>
        </div>
        <div className="console-actions">
        <button type="button" aria-label={paused?'Resume':'Pause'} title={paused?'Resume':'Pause'} onClick={()=>{if(paused) follow(); else {frozen.current=true;setPaused(true);}}}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d={paused?'M4 2v12l10-6z':'M3 2h3v12H3zM10 2h3v12h-3z'}/></svg>
        </button>
        <button type="button" aria-label="Copy" disabled={!visible.length} title="Copy all matching lines" onClick={()=>copy(visible.map(row=>row.raw).join('\n'))}><span className="material-symbols-outlined" aria-hidden="true">content_copy</span></button>
        <details ref={menu} className="relative" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open=false;}} onKeyDown={e=>{if(e.key==='Escape'){menu.current.open=false;menu.current.querySelector('summary').focus();}}}>
          <summary aria-label="More actions" title="More actions"><svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">{[3,9,15].map(y=><circle key={y} cx="9" cy={y} r="1.6"/>)}</svg></summary>
          <div className="absolute right-0 z-10 grid w-44 rounded-xl border border-border bg-surface p-1 shadow-lg">
            <button type="button" onClick={toggleScreen}>{fullscreen?'Exit fullscreen':'Fullscreen'}</button>
            <button type="button" className={colors.Error} disabled={clearing||connection!=='Live'||(!rows.length&&!pending)} onClick={()=>{menu.current.open=false;clear();}}>Clear</button>
          </div>
        </details>
        </div>
      </div>
      <div className="console-line console-head text-xs text-text-muted"><span>Time</span><span>Status</span><span>Model / Event</span><span>Latency</span></div>
      <div className="console-body relative">
        {notice && <span role="status" className="pointer-events-none absolute right-3 top-2 z-10 rounded-xl bg-surface px-3 py-2 text-xs shadow-md">{notice}</span>}
        <div ref={logRef} onScroll={onScroll} role="log" aria-label="Console logs" tabIndex={0} className="console-lines overflow-y-auto overscroll-contain border-t border-border bg-surface-2 py-2 font-mono text-xs text-text-main">
          {!visible.length && <div className="p-5 text-center font-sans text-text-secondary">
            <p>{rows.length?'No matching logs.':'No logs yet. New server output appears here as it happens.'}</p>
            {rows.length>0 && <Button size="sm" variant="outline" className="mt-3" onClick={()=>{setQuery('');setLevel('All');}}>Clear filters</Button>}
          </div>}
          {groupLines(visible).map(({lines})=>{
            const row=lines[0],open=selected===row.id;
            return <div key={row.id} className={row.level==='Error'?'bg-red-500/[.07]':''}>
              <button type="button" className="console-line hover:bg-black/5 dark:hover:bg-white/5" aria-expanded={open} onClick={()=>setSelected(open?null:row.id)}>
                <span className="text-text-muted">{highlight(row.time||'—',term)}</span>
                <span className={`border-l-2 pl-1 font-semibold ${colors[row.level]}`} style={{borderColor:row.tag||'transparent'}}>{highlight(row.label,term)}</span>
                <span className="flex min-w-0 items-center gap-1"><span className="truncate">{highlight(row.text,term)}</span>{lines.length>1 && <strong className="shrink-0 rounded-md bg-black/5 px-1 dark:bg-white/10">×{lines.length}</strong>}</span>
                <span className="console-duration">{highlight(formatLatency(row.latency),term)}</span>
              </button>
              {open && <div className="space-y-2 px-3 pb-3">
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-surface p-3 [overflow-wrap:anywhere]">{highlight(lines.map(line=>line.raw).join('\n'),term)}</pre>
                <Button size="sm" icon="content_copy" variant="outline" onClick={()=>copy(lines.map(line=>line.raw).join('\n'))}>{lines.length===1?'Copy line':`Copy ${lines.length} lines`}</Button>
              </div>}
            </div>;
          })}
        </div>
        {pending>0 && <div className="absolute inset-x-0 bottom-2 flex justify-center pointer-events-none"><Button size="sm" className="pointer-events-auto shadow-md" onClick={follow}><span aria-hidden="true">↓</span>{paused?'Resume · ':''}{pending} new {pending===1?'log':'logs'}</Button></div>}
      </div>
    </Card>
  </>;
}
