import { expect, it, vi } from 'vitest';
import { initTranslators } from '../../open-sse/translator/index.js';
import { FORMATS } from '../../open-sse/translator/formats.js';
import { handleStreamingResponse } from '../../open-sse/handlers/chatCore/streamingHandler.js';
import { createStreamController } from '../../open-sse/utils/streamHandler.js';
import { createSSETransformStreamWithLogger } from '../../open-sse/utils/stream.js';

vi.mock('@/lib/usageDb.js', () => ({ saveRequestDetail: async () => {}, appendRequestLog: async () => {} }));
await initTranslators();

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
