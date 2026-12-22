import {expect,it} from 'vitest';
import {groupPools,windowLabel} from '@/app/(dashboard)/dashboard/usage/components/speedFilters.js';

it('prioritizes alerts, then low windows, then enabled counts without changing source data',()=>{
  const pool=(provider,enabled,...values)=>({provider,enabled,measured:values.length?1:0,windows:values.map(remaining=>({remaining}))});
  const list=[pool('web',20),pool('normal',1,20),pool('big',12,80),pool('low',2,80,70,0),{...pool('alert',1,60),emptySoon:1}];
  const {visible,missing}=groupPools(list);
  expect(visible.map(p=>p.provider)).toEqual(['alert','low','big','normal']);
  expect(missing.map(p=>p.provider)).toEqual(['web']);
  expect(visible[1].windows[0].remaining).toBe(0);
  expect(list[3].windows[0].remaining).toBe(80);
  expect(groupPools([{...list[0],slow:1}]).visible).toHaveLength(1);
});
it('names quota windows like the Quota Tracker',()=>{
  expect(['session (5h)','weekly (7d)','premium_interactions','chat','gpt-5.5'].map(key=>windowLabel(key))).toEqual(['5h','Weekly','Premium interactions','Chat','gpt-5.5']);
  expect([windowLabel('session','codex'),windowLabel('session','other')]).toEqual(['5h','Session']);
});
it('formats known quota windows and preserves unknown model names',()=>{
  expect(['gemini_session','claude_gpt_session','gemini_weekly','custom-x'].map(key=>windowLabel(key))).toEqual(['Gemini (5h)','Claude & GPT (5h)','Gemini (Weekly)','custom-x']);
});
import {historyPage,sortModels,filterAccounts,filterSessions} from '@/app/(dashboard)/dashboard/usage/components/speedFilters.js';

it('uses consecutive ten-row pages across the 50-row API boundary and partial pages',()=>{
  const rows=Array.from({length:113},(_,i)=>i+1);
  for(const hourly of [true,false]){
    const seen=[];
    for(let page=0;page<12;page++){
      const start=Math.floor(page/5)*50;
      const data={hours:rows,rows:rows.slice(start,start+50),more:start+50<rows.length};
      const result=historyPage(data,hourly?'hours':'events',page);
      expect(result.more).toBe(page<11);
      seen.push(...result.rows);
    }
    expect(seen).toEqual(rows);
  }
});
it('puts missing metrics last, preserves zero and leaves source order intact',()=>{
  const rows=[null,0,8,1].map(n=>({p50TtftMs:n,avgCacheRatio:n}));
  expect(sortModels(rows,'p50TtftMs').map(r=>r.p50TtftMs)).toEqual([0,1,8,null]);
  expect(sortModels(rows,'avgCacheRatio').map(r=>r.avgCacheRatio)).toEqual([8,1,0,null]);
  expect(rows[0].p50TtftMs).toBeNull();
});
it('finds aliases by email and matches reliability by connection ID, including slow model flags',()=>{
  const byAccount=[{connectionId:'a',name:'team',email:'A@example.com',slowModels:['x']},{connectionId:'b',name:'team',rating:'slow'}];
  const health=byAccount.map(({connectionId,email})=>({connectionId,email,account:'team'}));
  expect(filterAccounts({byAccount,health},' a@EX ',true)).toEqual({accounts:[byAccount[0]],health:[health[0]]});
  expect(filterAccounts({byAccount,health},'team',true).accounts).toHaveLength(2);
});
it('filters switches and cache drops independently',()=>{
  const rows=[{switches:2},{cacheDrops:1},{switches:0,cacheDrops:0}];
  expect(filterSessions(rows,'switches')).toEqual([rows[0]]);
  expect(filterSessions(rows,'cacheDrops')).toEqual([rows[1]]);
});
