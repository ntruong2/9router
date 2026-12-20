import { createHash } from 'node:crypto';
import { getQuotaRemainingPercentage } from '../../../shared/services/smartQuota.js';

const HOUR=3600000, DAY=24*HOUR;
const hourOf=at=>Math.floor(at/HOUR)*HOUR;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const account=id=>hash(['codex',id]).slice(0,16);
const cleaned=new WeakMap();

function event(db,key,started,turn,kind,at,details) {
  const id=hash([key,started,turn,kind]);
  const column=kind==='switch'?'switches':'drops';
  if (!details) {
    const old=db.get('SELECT at FROM codexEvents WHERE id=?',[id]);
    if (!old) return;
    db.run('DELETE FROM codexEvents WHERE id=?',[id]);
    db.run(`UPDATE codexHours SET ${column}=${column}-1 WHERE hour=? AND bucket='events'`,[hourOf(old.at)]);
    return;
  }
  const data=JSON.stringify({session:hash(key).slice(0,12),...details});
  const existing=db.get('SELECT id FROM codexEvents WHERE id=?',[id]);
  db.run('INSERT OR REPLACE INTO codexEvents(id,at,kind,data) VALUES(?,?,?,?)',[id,at,kind,data]);
  if (!existing) db.run(`INSERT INTO codexHours(hour,bucket,${column}) VALUES(?,'events',1)
    ON CONFLICT(hour,bucket) DO UPDATE SET ${column}=${column}+1`,[hourOf(at)]);
}

export function recordSwitch(db,key,pin,to,at,reason) {
  const status=pin.releaseStatus;
  const label=Number.isInteger(status) && status>=400 && status<=599 ? `HTTP ${status}` :
    ['inactive','attempted','model-cooldown','model-disabled'].includes(reason) ? reason : 'unknown';
  event(db,key,pin.started,pin.turn,'switch',at,{from:account(pin.connectionId),to:account(to),reason:label});
}

export function reconcileDrops(db,key,started,samples,sample) {
  const pos=samples.indexOf(sample);
  if (pos<0) return;
  for (const i of [pos,pos+1]) {
    const prev=samples[i-1], next=samples[i];
    if (!prev || !next?.at || next.ratio>=0.5) continue;
    if (prev.ratio<0.8 && i===pos) continue;
    event(db,key,started,next.turn,'drop',next.at,prev.ratio<0.8 ? null : {
      before:prev.ratio,after:next.ratio,compact:!!next.compact,
      changes:Object.keys(next.tags).filter(k=>prev.tags[k]!==next.tags[k]),
      account:next.ref,
    });
  }
}

export {account as accountRef};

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
