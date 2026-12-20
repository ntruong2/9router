import { createHash } from 'node:crypto';
import { getQuotaRemainingPercentage } from '../../../shared/services/smartQuota.js';

const HOUR=3600000, DAY=24*HOUR;
const hourOf=at=>Math.floor(at/HOUR)*HOUR;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const account=id=>hash(['codex',id]).slice(0,16);
const cleaned=new WeakMap();

export function pruneHistory(db,now) {
  db.run('DELETE FROM codexSamples WHERE at < ?', [now-7*DAY]);
  db.run('DELETE FROM codexEvents WHERE at < ?', [now-7*DAY]);
  db.run('DELETE FROM codexHours WHERE hour < ?', [hourOf(now-30*DAY)]);
}

// Called inside the existing account/pin transaction. Roll back telemetry alone.
export function capture(db,write,now=Date.now()) {
  try {
    db.run('SAVEPOINT codex_telemetry');
    try {
      const clean=cleaned.get(db)!==hourOf(now);
      if (clean) pruneHistory(db,now);
      write();
      db.run('RELEASE codex_telemetry');
      if (clean) cleaned.set(db,hourOf(now));
    } catch (error) {
      db.run('ROLLBACK TO codex_telemetry');
      db.run('RELEASE codex_telemetry');
      throw error;
    }
  } catch { console.warn('[Codex] History write skipped'); }
}

export function recordQuota(db,id,snapshot,now=Date.now()) {
  const at=Date.parse(snapshot?.fetchedAt);
  if (!Number.isFinite(at) || at>now || at<now-7*DAY) return;
  const ref=account(id);
  for (const row of snapshot.quotas || []) {
    const bucket=row?.key;
    if (!['session','weekly'].includes(bucket)) continue;
    const remaining=getQuotaRemainingPercentage(row);
    if (remaining==null) continue;
    const deadline=Date.parse(row.resetAt) || null;
    const prev=db.get('SELECT at,remaining,deadline FROM codexSamples WHERE account=? AND bucket=? ORDER BY at DESC LIMIT 1',[ref,bucket]);
    if (prev && prev.at>=at) continue;
    const reset=Number(!!prev?.deadline && prev.deadline<=at && prev.deadline>prev.at && deadline>at);
    const used=prev && deadline>at && prev.deadline>at && Math.abs(deadline-prev.deadline)<60000
      ? Math.max(0,prev.remaining-remaining) : null;
    db.run('INSERT INTO codexSamples(account,bucket,at,remaining,deadline,used,resets) VALUES(?,?,?,?,?,?,?)',
      [ref,bucket,at,remaining,deadline,used,reset]);
    db.run(`INSERT INTO codexHours(hour,bucket,samples,used,resets) VALUES(?,?,1,?,?)
      ON CONFLICT(hour,bucket) DO UPDATE SET samples=samples+1,resets=resets+excluded.resets,
      used=CASE WHEN excluded.used IS NULL THEN used ELSE COALESCE(used,0)+excluded.used END`,
      [hourOf(at),bucket,used,reset]);
  }
}
