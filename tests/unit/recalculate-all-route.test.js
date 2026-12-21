import {it,expect,vi} from 'vitest';
import {POST} from '@/app/api/usage/recalculate/route.js';
vi.mock('@/lib/db/driver',()=>({getAdapter:async()=>({driver:'node:sqlite'})}));
vi.mock('@/lib/auth/dashboardSession',()=>({getDashboardAuthSession:async token=>token==='session'?{authenticated:true}:null}));
vi.mock('@/lib/db/recalculate',()=>({recalculate:async(file,period,preview,options)=>{
  if(!options?.all) throw Error('Missing scope');
  options.progress({completed:5000,delta:2});
  return {verified:true,backup:'pre-cost-test'};
}}));
it('requires confirmation and streams progress and verified completion for all batches',async()=>{
  const send=(token,confirm=true,site='same-origin',all=true)=>{
    const request=new Request('http://localhost/api/usage/recalculate',{method:'POST',headers:{'x-usage-preview':'1','sec-fetch-site':site},body:JSON.stringify({action:'apply',all,period:'7d',preview:'a'.repeat(64),confirm})});
    request.cookies={get:key=>key==='auth_token'&&token?{value:token}:undefined};
    return POST(request);
  };
  expect((await send(null)).status).toBe(401);
  expect((await send('invalid',true,'same-origin',false)).status).toBe(401);
  expect((await send('session',false)).status).toBe(400);
  expect((await send('session',true,'cross-site')).status).toBe(403);
  const res=await send('session');
  expect(res.status).toBe(200);
  expect((await res.text()).trim().split('\n').map(line=>JSON.parse(line))).toEqual([{completed:5000,delta:2},{report:{verified:true,backup:'pre-cost-test'}}]);
});
