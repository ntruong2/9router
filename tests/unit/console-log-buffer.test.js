import { it, expect } from 'vitest';
import { formatLogLine } from '@/lib/consoleLogBuffer.js';
import { parseLine, formatLatency } from '@/app/(dashboard)/dashboard/console-log/consoleView.js';

const now = new Date(2026, 11, 22, 9, 5, 7);

it('stamps lines that carry no time and leaves the ones that do alone', () => {
  expect(formatLogLine('log', '[DB] Driver: node:sqlite', now)).toBe('[09:05:07] [DB] Driver: node:sqlite');
  const own = '[22:33:45] 🟡 ✗ ERROR 401 · cgt/astra';
  expect(formatLogLine('log', own, now)).toBe(own);
});
it('keeps the console level of plain warnings and errors', () => {
  const warn = parseLine(formatLogLine('warn', '[Claude Usage] OAuth endpoint returned 401', now));
  expect(warn).toMatchObject({ time: '09:05:07', level: 'Warning', label: 'WARN', text: '[Claude Usage] OAuth endpoint returned 401' });
  expect(parseLine(formatLogLine('error', 'boom\n  at x', now))).toMatchObject({ level: 'Error', label: 'ERROR', text: 'boom\n  at x' });
  expect(parseLine(formatLogLine('error', '[22:33:45] boom', now))).toMatchObject({ time: '22:33:45', level: 'Error', text: 'boom' });
});
it('does not mark lines that already show their own level', () => {
  for (const text of ['[22:33:45] ⚠️  [AUTH] retry', '[WARN] slow', 'ERROR other']) {
    expect(formatLogLine('warn', text, now).endsWith(text)).toBe(true);
  }
});
it('drops blank lines', () => {
  expect(formatLogLine('log', '  \n', now)).toBeNull();
});
it('shows long latencies in seconds', () => {
  expect([formatLatency('310ms'), formatLatency('12400ms'), formatLatency(undefined)]).toEqual(['310ms', '12.4s', '']);
});
