import { expect, it } from 'vitest';
import { parseEmails, restoreOptions, restoreQueue, transition } from '../../src/app/(dashboard)/dashboard/providers/[id]/codexQueue.js';

const initial = transition(restoreQueue(null), { type: 'load', emails: parseEmails('a@example.org\nb@example.org') });
const active = transition(initial, { type: 'start', id: 1 });

it('normalizes duplicates and rejects credential lines without echoing them', () => {
  expect(parseEmails(' a@example.org\r\n\nA@example.org')).toEqual(['a@example.org']);
  for (const input of ['a@example.org----dummy', 'a@example.org----x----y', 'bad', '']) {
    expect(() => parseEmails(input)).toThrow('Invalid email list');
  }
});

it('restores progress paused, discarding malformed storage', () => {
  expect(restoreQueue(JSON.stringify(active.rows))).toEqual(initial);
  for (const value of ['{', '[{}]', '[{"email":"a@example.org----x","status":"pending"}]']) {
    expect(restoreQueue(value).rows).toEqual([]);
  }
});

it.each([null, 'b@example.org'])('pauses on missing or different identity: %s', email => {
  const paused = transition(active, { type: 'result', id: 1, email });
  expect(paused.attempt).toBeNull();
  expect(paused.rows).toEqual(initial.rows);
  expect(paused.mismatch).toBe(true);
});

it('ignores stale results after pause and duplicates after advancing', () => {
  const retry = transition(transition(active, { type: 'pause', id: 1 }), { type: 'start', id: 2 });
  const result = { type: 'result', email: 'A@example.org', id: 1 };
  expect(transition(retry, result)).toBe(retry);
  const next = transition(retry, { ...result, id: 2 });
  expect(next.rows.map(row => row.status)).toEqual(['connected', 'pending']);
  expect(transition(next, { ...result, id: 2 })).toBe(next);
});

it('can retry a skipped email after reload', () => {
  const skipped = transition(initial, { type: 'skip' });
  expect(skipped.rows[0].status).toBe('skipped');
  expect(transition(restoreQueue(JSON.stringify(skipped.rows)), { type: 'retry', email: 'a@example.org' })).toEqual(initial);
});

it('restarts a failed OAuth attempt without accepting its late success', () => {
  const retry = transition(active, { type: 'restart', id: 1, nextId: 2 });
  expect(retry.attempt).toBe(2);
  expect(transition(retry, { type: 'result', id: 1, email: 'a@example.org' })).toBe(retry);
  expect(transition(retry, { type: 'result', id: 2, email: 'a@example.org' }).rows[0].status).toBe('connected');
});

it('goes on to the next account only after a matching result', () => {
  const next = transition(active, { type: 'result', id: 1, email: 'a@example.org', nextId: 2 });
  expect(next.attempt).toBe(2);
  expect(next.rows.map(row => row.status)).toEqual(['connected', 'pending']);
  expect(transition(next, { type: 'result', id: 2, email: 'b@example.org', nextId: 3 }).attempt).toBeNull();
  expect(transition(active, { type: 'result', id: 1, email: 'b@example.org', nextId: 2 }).attempt).toBeNull();
});

it('keeps the chosen proxy across a reload', () => {
  expect(restoreOptions('{"autoNext":false,"proxyPoolId":"p1"}')).toEqual({ autoNext: false, proxyPoolId: 'p1' });
  for (const value of [null, '{', '{"proxyPoolId":5}']) expect(restoreOptions(value)).toEqual({ autoNext: true, proxyPoolId: '' });
});
