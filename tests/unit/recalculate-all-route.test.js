import {it,expect,vi} from 'vitest';
import {POST} from '@/app/api/usage/recalculate/route.js';
vi.mock('@/lib/db/driver',()=>({getAdapter:async()=>({driver:'node:sqlite'})}));
vi.mock('@/lib/auth/dashboardSession',()=>({verifyDashboardPassword:async p=>p==='fixture'}));
vi.mock('@/lib/db/recalculate',()=>({recalculate:async(file,period,preview,options)=>{
  if(!options?.all) throw Error('Missing scope');
  options.progress({completed:5000,delta:2});
  return {verified:true,backup:'pre-cost-test'};
}}));
it('requires confirmation and streams progress and verified completion for all batches',async()=>{
  const send=password=>POST(new Request('http://localhost/api/usage/recalculate',{method:'POST',headers:{'x-usage-preview':'1'},body:JSON.stringify({action:'apply',all:true,period:'7d',preview:'a'.repeat(64),password})}));
  expect((await send('')).status).toBe(403);
  const res=await send('fixture');
  expect(res.status).toBe(200);
  expect((await res.text()).trim().split('\n').map(line=>JSON.parse(line))).toEqual([{completed:5000,delta:2},{report:{verified:true,backup:'pre-cost-test'}}]);
});
