import { expect, it, vi } from 'vitest';
import { initTranslators } from '../../open-sse/translator/index.js';
import { FORMATS } from '../../open-sse/translator/formats.js';
import { handleStreamingResponse } from '../../open-sse/handlers/chatCore/streamingHandler.js';
import { createStreamController } from '../../open-sse/utils/streamHandler.js';
import { createSSETransformStreamWithLogger } from '../../open-sse/utils/stream.js';

import { buildOnStreamComplete } from '../../open-sse/handlers/chatCore/streamingHandler.js';
import { saveRequestDetail } from '@/lib/usageDb.js';
vi.mock('@/lib/usageDb.js', () => ({ saveRequestDetail: vi.fn(async () => {}), saveRequestUsage: async () => {}, appendRequestLog: async () => {} }));
await initTranslators();

it.each(['json','sse'])('records pinned usage for %s converted to JSON',async kind=>{
  const {handleNonStreamingResponse}=await import('../../open-sse/handlers/chatCore/nonStreamingHandler.js');
  const {handleForcedSSEToJson}=await import('../../open-sse/handlers/chatCore/sseToJsonHandler.js');
  const onSessionUsage=vi.fn();
  const usage={prompt_tokens:50,completion_tokens:2,prompt_tokens_details:{cached_tokens:30}};
  const msg={role:'assistant',content:'ok'};
  const options={provider:'openai',model:'test',body:{},sourceFormat:FORMATS.OPENAI,targetFormat:FORMATS.OPENAI,requestStartTime:Date.now(),onSessionUsage,appendLog:vi.fn(),trackDone:vi.fn(),reqLogger:{appendProviderResponse:vi.fn()}};
  options.reqLogger = {logProviderResponse:vi.fn(),logConvertedResponse:vi.fn()};
  const result=kind==='json'?await handleNonStreamingResponse({...options,providerResponse:Response.json({choices:[{message:msg}],usage})}):await handleForcedSSEToJson({...options,providerResponse:new Response(`data: ${JSON.stringify({choices:[{delta:msg,finish_reason:'stop'}],usage})}\n\ndata: [DONE]\n\n`,{headers:{'content-type':'text/event-stream'}})});
  expect(result.success).toBe(true);
  expect(onSessionUsage).toHaveBeenCalledTimes(1);
});

it('passes reported cache tokens to the pin exactly once, excluding unreported usage',async()=>{
  const onSessionUsage = vi.fn();
  const {onStreamComplete}=buildOnStreamComplete({provider:'codex',model:'test',body:{},requestStartTime:Date.now(),timing:{onSessionUsage}});
  onStreamComplete({}, {input_tokens:100,output_tokens:2,input_tokens_details:{cached_tokens:60}},Date.now(),{completed:true});
  await Promise.resolve();
  expect(onSessionUsage).toHaveBeenCalledWith(expect.objectContaining({prompt_tokens:100,cached_tokens:60}));
  onStreamComplete({}, {input_tokens:20,output_tokens:2},Date.now(),{completed:true});
  await Promise.resolve();
  expect(onSessionUsage).toHaveBeenCalledTimes(1);
});

async function translate(tail) {
  const data = 'data: {"type":"response.output_text.delta","delta":"Hello"}\n\n' + tail;
  const result = await handleStreamingResponse({
    providerResponse: new Response(data, { headers: { 'Content-Type': 'text/event-stream' } }),
    provider: 'codex', model: 'test', sourceFormat: FORMATS.OPENAI, targetFormat: FORMATS.OPENAI_RESPONSES,
    body: { messages: [] }, stream: true, requestStartTime: Date.now(), streamController: createStreamController(),
  });
  return { headers: result.response.headers, text: await result.response.text() };
}

const complete = 'data: {"type":"response.completed","response":{"usage":{"input_tokens":10,"output_tokens":2}}}';
it('recognizes visible text and STOP inside an Antigravity response', async () => {
  const done = vi.fn();
  const transform = createSSETransformStreamWithLogger(FORMATS.ANTIGRAVITY, FORMATS.OPENAI, 'antigravity', null,null,'test',null,{},done);
  const input = {response:{candidates:[{content:{parts:[{text:'ok'}]},finishReason:'STOP'}]}};
  await new Response(new Response(`data: ${JSON.stringify(input)}\n\n`).body.pipeThrough(transform)).text();
  expect(done.mock.calls[0][3]).toMatchObject({firstTextAt:expect.any(Number), completed:true});
});
it.each(['text','tool','mixed','truncated','failed','tool-failed','tool-truncated'])('separates stream timings for %s', async kind => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    const onSample = vi.fn();
    const timing = {prepare:10,upstream:90,codexTiming:{headersAt:1040,firstChunkAt:1060,releasedAt:1100}};
    const {onStreamComplete} = buildOnStreamComplete({provider:'codex', model:'test', body:{}, requestStartTime:1000, headersAt:1100, timing, onSample});
    const t = createSSETransformStreamWithLogger(FORMATS.OPENAI_RESPONSES, FORMATS.OPENAI, 'codex', null,null,'test',null,{},onStreamComplete);
    const result = new Response(t.readable).text();
    const writer = t.writable.getWriter();
    const send = async (at,data) => { clock.mockReturnValue(at); await writer.write(new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`)); };
    await send(1200,{type:'response.created',response:{id:'r'}});
    await send(1300,{type:'response.reasoning_summary_text.delta',delta:'thinking'});
    const tool=kind.startsWith('tool');
    if (tool || kind==='mixed') await send(1400,{type:'response.function_call_arguments.delta',delta:'{}'});
    if (!tool) await send(1500,{type:'response.output_text.delta',delta:'hello'});
    if (kind.endsWith('failed')) await send(1600,{type:'response.failed',response:{error:{message:'fixture'}}});
    else if (!kind.endsWith('truncated')) await send(1600,{type:'response.completed',response:{}});
    await writer.close();
    await result;
    expect(timing.streamFailed).toBe(/failed|truncated/.test(kind));
    const {latency} = saveRequestDetail.mock.calls.at(-1)[0];
    expect(latency).toMatchObject({prepare:10, upstream:90,upstreamHeaders:40,upstreamChunk:60,bootstrap:60});
    expect(latency).toMatchObject({headers:100,firstByte:200,firstText:tool?null:500,ttft:tool?200:500});
    if (timing.streamFailed) expect(onSample).not.toHaveBeenCalled();
    else expect(onSample).toHaveBeenCalledExactlyOnceWith(kind==='text'?500:400);
    if (tool || kind==='mixed') expect(latency.firstTool).toBe(400);
  } finally { clock.mockRestore(); }
});
it('accounts for usage before a client can close on DONE without waiting for EOF', async () => {
  const onComplete = vi.fn();
  const transform = createSSETransformStreamWithLogger(FORMATS.OPENAI_RESPONSES, FORMATS.OPENAI,
    'codex', null, null, 'test', null, {}, onComplete);
  const reader = transform.readable.getReader();
  const writer = transform.writable.getWriter();
  const write = writer.write(new TextEncoder().encode(complete + '\n\n'));
  await reader.read();
  const end = await reader.read();
  await write;
  try {
    expect(new TextDecoder().decode(end.value)).toBe('data: [DONE]\n\n');
    expect(onComplete).toHaveBeenCalledTimes(1);
  } finally { await reader.cancel(); }
});
it.each(['', '\n\n', '\n\ndata: [DONE]\n\n'])('ends translated chat once after usage with tail %j', async tail => {
  const {text} = await translate(complete + tail);
  expect(text).toContain('"finish_reason":"stop"');
  expect(text).toContain('"usage"');
  expect(text.match(/data: \[DONE\]/g)).toHaveLength(1);
  expect(text.endsWith('data: [DONE]\n\n')).toBe(true);
});
it('requests unbuffered SSE without marking a truncated reply complete', async () => {
  const {headers,text} = await translate('');
  expect(text).not.toContain('[DONE]');
  expect(text).not.toContain('"finish_reason":"stop"');
  expect(headers.get('x-accel-buffering')).toBe('no');
  expect(headers.get('cache-control')).toContain('no-transform');
});
