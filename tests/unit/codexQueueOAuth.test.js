import { expect, it } from 'vitest';
import { codexResult, queuedAuthUrl } from '../../src/shared/components/codexResult.js';

it.each([
  { status: 'done', email: 'a@example.org', connectionId: 'id' },
  { connection: { id: 'id', email: 'a@example.org', accessToken: 'private' } },
])('returns only the confirmed email and connection id to the queue', data => {
  expect(codexResult(data)).toEqual({ email: 'a@example.org', connectionId: 'id' });
});

it('does not guess identity for a connection without an email', () => {
  expect(codexResult({ connection: { id: 'id' }, email: 'other@example.org' })).toEqual({ email: null, connectionId: 'id' });
});

it('asks for a fresh sign-in with the queued address', () => {
  const url = new URL(queuedAuthUrl('https://auth.openai.com/oauth/authorize?state=s', 'a+b@example.org'));
  expect(Object.fromEntries(url.searchParams)).toEqual({ state: 's', prompt: 'login', login_hint: 'a+b@example.org' });
});
