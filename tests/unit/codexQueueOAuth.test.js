import { expect, it } from 'vitest';
import { codexResult } from '../../src/shared/components/codexResult.js';

it.each([
  { status: 'done', email: 'a@example.org', connectionId: 'id' },
  { connection: { email: 'a@example.org', accessToken: 'private' } },
])('returns only the confirmed email to the queue', data => {
  expect(codexResult(data)).toEqual({ email: 'a@example.org' });
});

it('does not guess identity for a connection without an email', () => {
  expect(codexResult({ connection: { id: 'id' }, email: 'other@example.org' })).toEqual({ email: null });
});
