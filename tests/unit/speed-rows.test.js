import { it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir, db, getSpeedRows;
const saved = process.env.DATA_DIR;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'speed-rows-'));
  process.env.DATA_DIR = dir;
  db = await (await import('@/lib/db/driver.js')).getAdapter();
  ({ getSpeedRows } = await import('@/lib/db/repos/usageRepo.js'));
  const now = Date.now(), meta = JSON.stringify({ totalMs: 900, ttftMs: 300, discount: 0.5, parts: { input: 1 } });
  db.transaction(() => {
    for (let i = 0; i < 25_000; i++) {
      // Three rows share each timestamp, so page edges fall inside a tie.
      const at = new Date(now - 60_000 - Math.floor(i / 3) * 3 * 23_000).toISOString();
      db.run('INSERT INTO usageHistory(timestamp,provider,model,connectionId,tokens,meta) VALUES(?,?,?,?,?,?)', [at, 'codex', `m${i}`, 'c1', '{"prompt_tokens":10}', meta]);
    }
    db.run('INSERT INTO usageHistory(timestamp,model,meta) VALUES(?,?,?)', [new Date(now - 8 * 864e5).toISOString(), 'too-old', meta]);
    db.run('INSERT INTO usageHistory(timestamp,model,meta) VALUES(?,?,?)', [new Date(now - 1000).toISOString(), 'untimed', '{}']);
  });
}, 60_000);
afterAll(() => {
  if (saved === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = saved;
  try { db.close?.(); rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold the file */ }
});

it('covers the whole 7 days once each, oldest first', async () => {
  const { rows } = await getSpeedRows('7d');
  expect(rows).toHaveLength(25_000);
  expect(new Set(rows.map(r => r.model)).size).toBe(25_000);
  expect(rows.every((r, i) => !i || rows[i - 1].timestamp <= r.timestamp)).toBe(true);
  expect(rows[0]).toMatchObject({ connectionId: 'c1', tokens: { prompt_tokens: 10 }, meta: { totalMs: 900, ttftMs: 300, discount: 0.5 } });
}, 30_000);
it('lets other work run between pages', async () => {
  let turns = 0, done = false;
  const tick = () => { if (!done) { turns++; setImmediate(tick); } };
  setImmediate(tick);
  await getSpeedRows('7d');
  done = true;
  expect(turns).toBeGreaterThan(5);
}, 30_000);
