import {expect,it} from 'vitest';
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
