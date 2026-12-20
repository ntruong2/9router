import {it,expect} from 'vitest';
import {CodexExecutor} from '../../open-sse/executors/codex.js';
import {parseUpstreamError} from '../../open-sse/utils/error.js';

it.each([['usage_limit_reached','quota'],['insufficient_quota','quota'],['rate_limit_exceeded','rate'],['rate_limit_error','rate'],['other','unknown']])('classifies %s using structured evidence',async(code,kind)=>{
  const response=Response.json({error:{code,message:'private text'}},{status:429});
  expect((await parseUpstreamError(response,new CodexExecutor())).limitKind).toBe(kind);
});
