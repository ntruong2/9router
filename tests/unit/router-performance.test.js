import { expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createSessionLoadState, reserveConnectionLoad, waitForConnectionLoad } from '@/shared/services/sessionLoad.js';
import { buildSpeedStats } from '@/shared/services/speedStats.js';
import { __test__ as details } from '@/lib/db/repos/requestDetailsRepo.js';
import { getProviderConnections, updateProviderConnection } from '@/lib/db/repos/connectionsRepo.js';
import { checkAndRefreshToken } from '@/sse/services/tokenRefresh.js';

it('isolates concurrent refresh results across rotated tokens',async()=>{
  const {withCredentialRefreshLock:lock}=await vi.importActual('open-sse/services/oauthCredentialManager.js');
  expect(await Promise.all(['old','new'].map(refreshToken=>lock('codex',{connectionId:'id',refreshToken},()=>refreshToken)))).toEqual(['old','new']);
});

const mocks = vi.hoisted(() => ({ update:vi.fn(async()=>true), refresh:vi.fn(async()=>({accessToken:'fresh',refreshToken:'next'})), all:vi.fn() }));
vi.mock('@/lib/db/driver.js',()=>({getAdapter:async()=>({all:mocks.all,transaction:fn=>fn(),get:()=>({data:'{"refreshToken":"new"}'})})}));
it('rejects stale refresh writes inside the transaction',async()=>{
  expect(await updateProviderConnection('id',{accessToken:'stale'},{expectedRefreshToken:'old'})).toBeNull();
});
vi.mock('@/lib/localDb.js',()=>({getProviderConnectionById:async()=>null,updateProviderConnection:mocks.update}));
vi.mock('open-sse/services/oauthCredentialManager.js',()=>({shouldRefreshCredentials:()=>true,refreshProviderCredentials:mocks.refresh}));

it('coalesces rotated credentials and writes without sharing slot callbacks',async()=>{
  const slots=[vi.fn(),vi.fn()];
  const results=await Promise.all(slots.map(releaseChatSlot=>checkAndRefreshToken('codex',{connectionId:'same',refreshToken:'old',releaseChatSlot})));
  expect(results.map(r=>r.releaseChatSlot)).toEqual(slots);
  expect(results.map(r=>r.accessToken)).toEqual(['fresh','fresh']);
  expect(mocks.update).toHaveBeenCalledTimes(1);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  await checkAndRefreshToken('codex',{connectionId:'same',refreshToken:'next'});
  expect(mocks.update).toHaveBeenCalledTimes(2);
});

it('omits historical quota samples only on routing reads for 1000 active accounts',async()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE providerConnections(id TEXT,provider TEXT,isActive INTEGER,priority INTEGER,data TEXT,authType TEXT,name TEXT,email TEXT,createdAt TEXT,updatedAt TEXT)');
    const insert=db.prepare('INSERT INTO providerConnections(id,provider,isActive,priority,data) VALUES(?,?,?,?,?)');
    const data=JSON.stringify({accessToken:'fake',smartQuotaSnapshot:{ok:true},smartQuotaHistory:Array(50).fill({remainingPercentage:70})});
    for(let i=0;i<1000;i++)insert.run(String(i),'codex',1,1000-i,data);
    mocks.all.mockImplementation((sql,params)=>db.prepare(sql).all(...params));
    const filter={provider:'codex',isActive:true};
    const normal=await getProviderConnections(filter);
    const slim=await getProviderConnections({...filter,routingOnly:true});
    expect(normal[0].smartQuotaHistory).toHaveLength(50);
    expect(slim).toHaveLength(1000);
    expect(slim[0]).toMatchObject({id:'999',accessToken:'fake',smartQuotaSnapshot:{ok:true}});
    expect(slim[0].smartQuotaHistory).toBeUndefined();
    expect(JSON.stringify(slim).length).toBeLessThan(JSON.stringify(normal).length/3);
  } finally { db.close(); }
});

it('detaches large contexts before buffering while sanitizing previews',()=>{
  const request={headers:{authorization:'secret'},messages:[{content:'a'.repeat(1_000_000)}]};
  const out=details.prepareDetail({request,providerRequest:request},5120);
  expect(out.request._truncated).toBe(true);
  expect(JSON.stringify(out.request)).not.toContain('secret');
  expect(JSON.stringify(out).length).toBeLessThan(1000);
  expect(request.headers.authorization).toBe('secret');
});

it('only wakes capacity waiters for the released provider',async()=>{
  const state=createSessionLoadState();
  const releaseA=reserveConnectionLoad(state,'a',{provider:'codex'});
  const releaseB=reserveConnectionLoad(state,'b',{provider:'claude'});
  const pending=waitForConnectionLoad(state,state.version,1000,null,'claude');
  releaseA();
  const remaining=state.waiters.size;
  releaseB();
  expect(await pending).toBe(true);
  expect(remaining).toBe(1);
});

it('separates missing timings, p95 and persistently slow peers on the same model',()=>{
  const rows=Array.from({length:20},(_,i)=>({provider:'cx',model:'a',connectionId:i<15?'normal':'slow',meta:{totalMs:20000,ttftMs:i<15?1000:10000,prepareMs:5,upstreamMs:800,firstTextMs:1000,headersMs:850}}));
  const stats=buildSpeedStats([...rows,{meta:{totalMs:100}}]);
  expect(stats.overall).toMatchObject({avgTtftMs:3250,p95TtftMs:10000,p50PrepareMs:5,p50UpstreamMs:800,p50AfterHeadersMs:150});
  expect(stats.byAccount.find(a=>a.connectionId==='slow').slowModels).toEqual(['cx/a']);
  expect(stats.byAccount[0].slowModels).toEqual([]);
});
