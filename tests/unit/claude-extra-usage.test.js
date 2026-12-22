import { expect, it, vi } from 'vitest';
import { ClaudeExecutor } from '../../open-sse/executors/claude.js';
import { DefaultExecutor } from '../../open-sse/executors/default.js';
import { checkFallbackError } from '../../open-sse/services/accountFallback.js';
import { proxyAwareFetch } from '../../open-sse/utils/proxyFetch.js';

vi.mock('../../open-sse/utils/proxyFetch.js', () => ({ proxyAwareFetch: vi.fn() }));

const message = 'Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going.';

it.each(['claude', 'anthropic'])('%s applies header overrides once and returns extra usage errors without retry', async provider => {
  proxyAwareFetch.mockClear();
  const error = { type: 'invalid_request_error', message };
  proxyAwareFetch.mockImplementation(async () => Response.json({ error }, { status: 400 }));
  const executor = provider === 'claude' ? new ClaudeExecutor() : new DefaultExecutor(provider);
  const { response } = await executor.execute({
    model: 'claude-opus-5-5', body: { messages: [], max_tokens: 10 }, stream: true,
    credentials: provider === 'claude' ? { accessToken: 'fixture' } : { apiKey: 'fixture' },
    providerOverrides: { headers: { 'aCcEpT': 'text/event-stream', 'ANTHROPIC-VERSION': '2023-06-01' } },
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error });
  expect(proxyAwareFetch).toHaveBeenCalledTimes(1);
  expect(checkFallbackError(400, message, 0, provider).shouldFallback).toBe(false);
  const headers = new Headers(proxyAwareFetch.mock.calls[0][1].headers);
  expect(headers.get('content-type')).toBe('application/json');
  expect(headers.get('accept')).toBe('text/event-stream');
  expect(headers.get('anthropic-version')).toBe('2023-06-01');
});
