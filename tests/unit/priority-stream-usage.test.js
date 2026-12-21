import {it,expect,vi} from 'vitest';
import {CodexExecutor} from '../../open-sse/executors/codex.js';
import {buildOnStreamComplete} from '../../open-sse/handlers/chatCore/streamingHandler.js';
import {usageModel} from '../../open-sse/providers/usagePricing.js';
const saved=vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock('@/lib/usageDb.js',()=>({saveRequestUsage:saved,saveRequestDetail:async()=>{},appendRequestLog:async()=>{},trackPendingRequest:()=>{}}));

it.each([['(low)','priority','(fast-low)'],['(low)',undefined,'(low)'],['(fast-low)','priority','(fast-low)'],['','priority','(fast)']])('tracks transformed Codex %s tier %s at stream completion',(suffix,tier,expected)=>{
  const base='gpt-6.3-astra',model=base+suffix;
  const body={model:base,input:'synthetic',service_tier:tier};
  const finalBody=new CodexExecutor().transformRequest(model,body,true,{});
  const {onStreamComplete}=buildOnStreamComplete({provider:'codex',model,body,finalBody,stream:true,requestStartTime:Date.now()});
  onStreamComplete({content:'ok'},{prompt_tokens:10,completion_tokens:2},Date.now(),{completed:true});
  const entry=saved.mock.lastCall[0];
  expect(entry.tokens.service_tier).toBe(tier);
  expect(usageModel(entry.model,entry.tokens.service_tier)).toBe(base+expected);
});
