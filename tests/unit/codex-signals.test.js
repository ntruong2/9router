import {it,expect} from 'vitest';
import {CodexExecutor} from '../../open-sse/executors/codex.js';
import {parseUpstreamError} from '../../open-sse/utils/error.js';
import {summarizeDelay} from '@/lib/workerResources.js';
it('retains the reset deadline on code-only usage errors',async()=>{
  const response=Response.json({error:{code:'usage_limit_reached',resets_in_seconds:60}},{status:429});
  const before=Date.now();
  expect((await parseUpstreamError(response,new CodexExecutor())).resetsAtMs).toBeGreaterThanOrEqual(before+60000);
});

it('reports only recent timer delays with nearest-rank P95 and an honest warm-up',()=>{
  const values=Array.from({length:20},(_,i)=>({at:70000+i,ms:i+1}));
  expect(summarizeDelay([{at:0,ms:500},...values],71000)).toEqual({samples:20,p50:10,p95:19,max:20});
  expect(summarizeDelay([],71000)).toEqual({samples:0,p50:null,p95:null,max:null});
});

it.each([['usage_limit_reached','quota'],['insufficient_quota','quota'],['rate_limit_exceeded','rate'],['rate_limit_error','rate'],['other','unknown']])('classifies %s using structured evidence',async(code,kind)=>{
  const response=Response.json({error:{code,message:'private text'}},{status:429});
  expect((await parseUpstreamError(response,new CodexExecutor())).limitKind).toBe(kind);
});
