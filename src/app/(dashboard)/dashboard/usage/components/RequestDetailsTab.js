"use client";

import { useState, useEffect, useCallback } from "react";
import Card from "@/shared/components/Card";
import Button from "@/shared/components/Button";
import Drawer from "@/shared/components/Drawer";
import Pagination from "@/shared/components/Pagination";
import { cn } from "@/shared/utils/cn";
import { AI_PROVIDERS, getProviderByAlias } from "@/shared/constants/providers";
import { getInputTokens, getOutputTokens, getCachedTokens, getCacheCreationTokens, fmtCompactTokens } from "./tokenDisplay";
import { SPEED_RATING_THRESHOLDS } from '@/shared/services/speedStats';
import './requests.css';

const emptyFilters = {provider:'',range:'',model:'',status:'',startDate:'',endDate:''};
const field='lg-inset h-10 min-w-0 w-full rounded-full px-3 text-base sm:text-sm';
const formatTime = ms => !Number.isFinite(ms) ? '—' : ms<1000 ? `${ms}ms` : `${(ms/1000).toFixed(1)}s`;

function RequestJson({detail}) {
  const [message,setMessage]=useState('');
  const [open,setOpen]=useState(false);
  const redacted=['request','providerRequest','providerResponse','response'].some(key=>detail[key]?.redacted);
  const json=()=>JSON.stringify(detail,null,2);
  async function copy(){
    try { await navigator.clipboard.writeText(json()); setMessage('Copied'); }
    catch { setOpen(true); setMessage('Copy unavailable. Select the JSON below.'); }
  }
  return <div className="space-y-3 text-xs text-text-muted">
    {redacted && <p>Conversation content is hidden for privacy. Only the returned data is included.</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button variant="secondary" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Hide JSON':'View JSON'}</Button>
      <Button variant="outline" onClick={copy} icon="content_copy">Copy JSON</Button>
    </div>
    <span role="status">{message}</span>
    {open && <pre className="max-h-80 overflow-auto rounded-xl bg-surface-2 p-3 text-text-main">{json()}</pre>}
  </div>;
}

function RequestRow({detail,provider,onOpen}) {
  const input=getInputTokens(detail.tokens), cached=getCachedTokens(detail.tokens);
  const ratio=input>0 ? Math.round(100*cached/input) : null;
  const ttft=detail.latency?.ttft;
  const color=!Number.isFinite(ttft)?'text-text-muted':ttft<=SPEED_RATING_THRESHOLDS.smooth.p50?'text-green-700 dark:text-green-400':ttft<=SPEED_RATING_THRESHOLDS.normal.p50?'text-amber-800 dark:text-amber-300':'text-red-700 dark:text-red-400';
  const date=new Date(detail.timestamp);
  return <button data-request="" type="button" onClick={onOpen} className="request-grid w-full text-left text-xs tabular-nums hover:bg-surface-2 focus-visible:outline-primary" aria-haspopup="dialog">
    <time className="rq-time text-text-muted" title={date.toLocaleString()}>{date.toLocaleDateString(undefined,{month:'short',day:'numeric'})} · {date.toLocaleTimeString(undefined,{hour12:false})}</time>
    <span className="rq-model flex min-w-0 items-center gap-2 font-medium" title={detail.model}>
      <span className={`size-2 shrink-0 rounded-full ${detail.status==='success'?'bg-green-500':detail.status==='error'?'bg-red-500':'bg-text-muted'}`} title={detail.status}/>
      <span className="sr-only">{detail.status}</span><span className="truncate">{detail.model}</span>
    </span>
    <span className="rq-provider truncate text-text-muted" title={provider}>{provider}</span>
    <span className="rq-input" title={input.toLocaleString()}><span className="rq-label">In </span>{fmtCompactTokens(input)}</span>
    <span className="rq-cache flex items-center justify-end gap-1" title={`${cached.toLocaleString()} cached · ${getCacheCreationTokens(detail.tokens).toLocaleString()} created`}>
      <span className="rq-label">Cache</span>
      {ratio!==null && <span className="rq-track h-1 w-10 overflow-hidden rounded-full bg-surface-3"><span className="block h-full bg-emerald-500" style={{width:`${ratio}%`}}/></span>}
      {ratio==null?'—':`${ratio}%`}
    </span>
    <span className="rq-output" title={getOutputTokens(detail.tokens).toLocaleString()}><span className="rq-label">Out </span>{fmtCompactTokens(getOutputTokens(detail.tokens))}</span>
    <span className={`rq-ttft font-medium ${color}`}><span className="rq-label">TTFT </span>{formatTime(ttft)}</span>
    <span className="rq-total"><span className="rq-label">Total </span>{formatTime(detail.latency?.total)}</span>
    <span className="rq-arrow material-symbols-outlined text-[16px] text-text-muted" aria-hidden="true">chevron_right</span>
  </button>;
}

let providerNameCache = null;
let providerNodesCache = null;

async function fetchProviderNames() {
  if (providerNameCache && providerNodesCache) {
    return { providerNameCache, providerNodesCache };
  }

  const nodesRes = await fetch("/api/provider-nodes");
  const nodesData = await nodesRes.json();
  const nodes = nodesData.nodes || [];
  providerNodesCache = {};

  for (const node of nodes) {
    providerNodesCache[node.id] = node.name;
  }

  providerNameCache = {
    ...AI_PROVIDERS,
    ...providerNodesCache
  };

  return { providerNameCache, providerNodesCache };
}

function getProviderName(providerId, cache) {
  if (!providerId) return providerId;
  if (!cache) return providerId;

  const cached = cache[providerId];

  if (typeof cached === 'string') {
    return cached;
  }

  if (cached?.name) {
    return cached.name;
  }

  const providerConfig = getProviderByAlias(providerId) || AI_PROVIDERS[providerId];
  return providerConfig?.name || providerId;
}

export default function RequestDetailsTab() {
  const [details, setDetails] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 20,
    totalItems: 0,
    totalPages: 0
  });
  const [loading, setLoading] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [providers, setProviders] = useState([]);
  const [providerNameCache, setProviderNameCache] = useState(null);
  const fetchProviders = useCallback(async () => {
    try {
      const res = await fetch("/api/usage/providers");
      const data = await res.json();
      setProviders(data.providers || []);

      const cache = await fetchProviderNames();
      setProviderNameCache(cache.providerNameCache);
    } catch (error) {
      console.error("Failed to fetch providers:", error);
    }
  }, []);

  const [filters,setFilters]=useState(emptyFilters);
  const [draft,setDraft]=useState(null);
  const [revision,setRevision]=useState(0);
  const [error,setError]=useState(false);
  const [since,setSince]=useState(Date.now);
  const custom=filters.range==='custom';
  const advanced=Number(!!filters.model)+Number(!!filters.status)+Number(custom);
  const invalid=draft?.range==='custom' && draft.startDate && draft.endDate && draft.startDate>draft.endDate;
  function apply(next){
    setFilters(next);setDraft(null);setSince(Date.now());
    setPagination(old=>({...old,page:1}));
  }
  useEffect(()=>{fetchProviders();},[fetchProviders]);
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      setLoading(true);setError(false);
      try {
        const params=new URLSearchParams({page:String(pagination.page),pageSize:String(pagination.pageSize)});
        for(const key of ['provider','model','status']) if(filters[key])params.set(key,filters[key]);
        if(custom){
          for(const key of ['startDate','endDate']) if(filters[key])params.set(key,new Date(filters[key]).toISOString());
        }else if(filters.range) params.set('startDate',new Date(since-Number(filters.range)*3600000).toISOString());
        const res=await fetch(`/api/usage/request-details?${params}`,{signal:controller.signal,cache:'no-store'});
        if(!res.ok)throw new Error();
        const data=await res.json();
        if(controller.signal.aborted)return;
        setDetails(data.details||[]);setPagination(old=>({...old,...data.pagination}));
      }catch{if(!controller.signal.aborted)setError(true);}
      finally{if(!controller.signal.aborted)setLoading(false);}
    }
    load();return ()=>controller.abort();
  },[pagination.page,pagination.pageSize,filters,custom,since,revision]);

  return (
    <div className="min-w-0 space-y-3">
    <div data-requests="" className="min-w-0 space-y-3 text-text-main">
      <Card padding="xs">
        <div className="rq-toolbar flex flex-wrap items-center gap-2">
          <select aria-label="Provider" className={`${field} flex-1`} value={filters.provider} onChange={e=>apply({...filters,provider:e.target.value})}>
            <option value="">All providers</option>{providers.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
          </select>
          <select aria-label="Time range" className={`${field} flex-1`} value={filters.range} onChange={e=>e.target.value==='custom'?setDraft({...filters,range:'custom'}):apply({...filters,range:e.target.value,startDate:'',endDate:''})}>
            <option value="">All time</option><option value="1">Last hour</option><option value="6">Last 6 hours</option><option value="24">Last 24 hours</option><option value="168">Last 7 days</option><option value="custom">Custom dates</option>
          </select>
          <Button variant="secondary" icon="tune" aria-expanded={!!draft} onClick={()=>setDraft(draft?null:{...filters})}>Filters{advanced?` (${advanced})`:''}</Button>
          <Button variant="ghost" aria-label="Refresh requests" icon="refresh" className="size-10 px-0" disabled={loading} onClick={()=>{setSince(Date.now());setRevision(n=>n+1);}}/>
          {!!(filters.range||filters.provider||advanced) && <Button variant="ghost" onClick={()=>apply(emptyFilters)}>Clear</Button>}
        </div>
        {draft && <form className="mt-3 grid gap-3 border-t border-border pt-3 text-xs sm:grid-cols-2" onSubmit={e=>{e.preventDefault();if(!invalid)apply({...draft,model:draft.model.trim()});}}>
          <label>Model name<input className={`${field} mt-1`} placeholder="Exact model ID" value={draft.model} onChange={e=>setDraft({...draft,model:e.target.value})}/></label>
          <label>Request status<select className={`${field} mt-1`} value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value})}><option value="">All statuses</option><option value="success">Success</option><option value="error">Error</option></select></label>
          {['startDate','endDate'].map((key,i)=><label key={key} className="min-w-0">{i?'End':'Start'} (local time)<input type="datetime-local" className={`${field} mt-1`} value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value,range:'custom'})}/></label>)}
          {invalid && <p role="alert" className="text-red-600">End must be after start.</p>}
          <div className="col-span-full flex justify-end gap-2"><Button variant="ghost" onClick={()=>setDraft(null)}>Cancel</Button><Button type="submit" disabled={!!invalid || (draft.range==='custom'&&!draft.startDate&&!draft.endDate)}>Apply filters</Button></div>
        </form>}
      </Card>
      <Card padding="none" className="overflow-hidden">
        <div className="request-grid rq-head bg-surface-2 text-xs font-medium text-text-muted">{['Time','Model','Provider','Input','Cache','Output','TTFT','Total'].map(label=><span key={label}>{label}</span>)}</div>
        {loading || error || !details.length ? <p role="status" className="p-6 text-center text-sm text-text-muted">{loading?'Loading…':error?'Could not load requests. Try refreshing.':'No matching requests.'}</p> : <div className="divide-y divide-border">
          {details.map(detail=><RequestRow key={detail.id} detail={detail} provider={getProviderName(detail.provider,providerNameCache)} onOpen={()=>{setSelectedDetail(detail);setIsDrawerOpen(true);}}/>)}
        </div>}
        {!loading && !error && pagination.totalItems>0 && <Pagination className="rq-pages border-t border-border" currentPage={pagination.page} pageSize={pagination.pageSize} totalItems={pagination.totalItems} onPageChange={page=>setPagination(old=>({...old,page}))} onPageSizeChange={pageSize=>setPagination(old=>({...old,pageSize,page:1}))}/>}
      </Card>
    </div>
      <Drawer
        className="request-drawer"
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title="Request Details"
        width="lg"
      >
        {selectedDetail && (
          <div className="space-y-4 [overflow-wrap:anywhere]">
            <div className="grid min-w-0 grid-cols-1 gap-3 rounded-2xl bg-surface-2 p-3 text-sm sm:grid-cols-2">
              <div>
                <span className="text-text-muted">ID:</span>{" "}
                <span className="break-all font-mono text-text-main">{selectedDetail.id}</span>
              </div>
              <div>
                <span className="text-text-muted">Timestamp:</span>{" "}
                <span className="text-text-main">{new Date(selectedDetail.timestamp).toLocaleString()}</span>
              </div>
              <div>
                 <span className="text-text-muted">Provider:</span>{" "}
                 <span className="text-text-main font-medium">{getProviderName(selectedDetail.provider, providerNameCache)}</span>
               </div>
              <div>
                <span className="text-text-muted">Model:</span>{" "}
                <span className="text-text-main font-mono">{selectedDetail.model}</span>
              </div>
              <div>
                <span className="text-text-muted">Status:</span>{" "}
                <span className={cn(
                  "font-medium",
                  selectedDetail.status === "success" ? "text-green-600" : "text-red-600"
                )}>
                  {selectedDetail.status}
                </span>
              </div>
              <div>
                <span className="text-text-muted">Latency:</span>{" "}
                <span className="text-text-main font-mono">
                  TTFT {selectedDetail.latency?.ttft == null?'—':`${selectedDetail.latency.ttft}ms`} / Total {selectedDetail.latency?.total == null?'—':`${selectedDetail.latency.total}ms`}
                </span>
              </div>
              <div>
                <span className="text-text-muted">Input Tokens:</span>{" "}
                <span className="text-text-main font-mono">
                  {getInputTokens(selectedDetail.tokens).toLocaleString()}
                </span>
              </div>
              {getCachedTokens(selectedDetail.tokens) > 0 && (
                <div>
                  <span className="text-text-muted">Cached Tokens:</span>{" "}
                  <span className="text-text-main font-mono">
                    {getCachedTokens(selectedDetail.tokens).toLocaleString()}
                  </span>
                </div>
              )}
              {getCacheCreationTokens(selectedDetail.tokens) > 0 && (
                <div>
                  <span className="text-text-muted">Cache Creation:</span>{" "}
                  <span className="text-text-main font-mono">
                    {getCacheCreationTokens(selectedDetail.tokens).toLocaleString()}
                  </span>
                </div>
              )}
              <div>
                <span className="text-text-muted">Output Tokens:</span>{" "}
                <span className="text-text-main font-mono">
                  {getOutputTokens(selectedDetail.tokens).toLocaleString()}
                </span>
              </div>
            </div>

            {selectedDetail.pxpipe && (
              <div className="rounded-lg border border-black/5 dark:border-white/5 p-4">
                <div className="flex items-center gap-2 mb-2">
                  <span className="material-symbols-outlined text-[18px] text-text-muted">image</span>
                  <span className="font-semibold text-sm text-text-main">PXPIPE</span>
                  <span className={cn(
                    "text-xs px-2 py-0.5 rounded",
                    selectedDetail.pxpipe.applied
                      ? "bg-green-500/15 text-green-600"
                      : "bg-amber-500/15 text-amber-600"
                  )}>
                    {selectedDetail.pxpipe.applied ? "Activated" : "Skipped"}
                  </span>
                </div>
                {selectedDetail.pxpipe.applied ? (
                  <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    <div>
                      <span className="text-text-muted block text-xs">Original (est.)</span>
                      <span className="font-mono">{(selectedDetail.pxpipe.tokensBeforeEst || 0).toLocaleString()} tokens</span>
                    </div>
                    <div>
                      <span className="text-text-muted block text-xs">Compressed (est.)</span>
                      <span className="font-mono">{(selectedDetail.pxpipe.tokensAfterEst || 0).toLocaleString()} tokens</span>
                    </div>
                    <div>
                      <span className="text-text-muted block text-xs">Saved</span>
                      <span className="font-mono text-green-600">{selectedDetail.pxpipe.savedPct || 0}%</span>
                    </div>
                    <div>
                      <span className="text-text-muted block text-xs">Images</span>
                      <span className="font-mono">{selectedDetail.pxpipe.imageCount || 0} ({selectedDetail.pxpipe.durationMs || 0}ms)</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-text-muted">
                    Reason: <span className="font-mono">{selectedDetail.pxpipe.reason}</span>
                    {selectedDetail.pxpipe.detail ? ` — ${selectedDetail.pxpipe.detail}` : ""}
                  </p>
                )}
              </div>
            )}

            <RequestJson detail={selectedDetail} />
          </div>
        )}
      </Drawer>
    </div>
  );
}
