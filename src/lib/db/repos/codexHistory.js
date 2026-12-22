import { createHash } from 'node:crypto';
import { forecastQuota, getQuotaRemainingPercentage, SMART_QUOTA_STALE_MS } from '../../../shared/services/smartQuota.js';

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
  event(db,key,pin.started,pin.turn,'switch',at,{from:account(pin.connectionId),to:account(to),reason:label,
    ...(status===429 && {limitKind:pin.limitKind||'unknown'})});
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
      gapMs:prev.at!=null ? Math.max(0,next.at-prev.at) : null,
      prefixDelta:Number.isFinite(prev.prefixLength) && Number.isFinite(next.prefixLength)
        ? next.prefixLength-prev.prefixLength : null,
      changes:Object.keys(next.tags).filter(k=>prev.tags[k]!==next.tags[k]),
      account:next.ref,
    });
  }
}

export {account as accountRef};

function forecast(accounts,bucket,now) {
  const result={enabled:accounts.length,covered:0,atRisk:0,empty:0,earliest:null};
  for (const c of accounts) {
    const latest=c.smartQuotaSnapshot;
    const at=Date.parse(latest?.fetchedAt);
    const current=latest?.quotas?.find(q=>q.key===bucket);
    const end=Date.parse(current?.resetAt);
    const remaining=getQuotaRemainingPercentage(current);
    if (!(end>now && at<=now && now-at<=SMART_QUOTA_STALE_MS) || remaining==null) continue;
    if (remaining===0) { result.empty++; continue; }
    const series=[];
    let nextRemaining=remaining;
    for (const s of [...(c.smartQuotaHistory || [])].reverse()) {
      const time=Date.parse(s.fetchedAt);
      if (!(time<at && time>=now-DAY)) continue;
      const q=s.quotas?.find(row=>row.key===bucket);
      const value=getQuotaRemainingPercentage(q);
      if (value==null) continue;
      if (value<nextRemaining || !(Math.abs(Date.parse(q.resetAt)-end)<60000)) break;
      nextRemaining=value;
      series.unshift({fetchedAt:s.fetchedAt,quotas:[{key:bucket,resetAt:current.resetAt,remainingPercentage:value}]});
    }
    if (!series.some(s=>Date.parse(s.fetchedAt)<=at-60000)) continue;
    result.covered++;
    series.push({fetchedAt:latest.fetchedAt,quotas:[{...current,remainingPercentage:remaining}]});
    const estimate=forecastQuota(series,null,now);
    if (!estimate) continue;
    result.atRisk++;
    const when=Date.parse(estimate.estimatedAt);
    result.earliest=Math.min(result.earliest??when,when);
  }
  return result;
}

export function readHistory(db,period,accounts,now=Date.now(),view='events',page=0) {
  const start=now-({'24h':1,'7d':7,'30d':30}[period])*DAY;
  const detail=Math.max(start,now-7*DAY);
  const codex=accounts.filter(c=>c.provider==='codex');
  const active=codex.filter(c=>c.isActive!==false);
  // Accounts turned off since keep their name in past rows.
  const names=new Map(codex.map(c=>[account(c.id),c.name || c.email || account(c.id).slice(0,8)]));
  const label=ref=>names.get(ref)||ref?.slice(0,8);
  const hours=db.all(`SELECT * FROM codexHours WHERE hour BETWEEN ? AND ? ORDER BY hour DESC,bucket`,[hourOf(start),now]);
  // Recompute the first partial hour where raw observations are still retained.
  if (start===detail && start!==hourOf(start)) {
    while (hours.at(-1)?.hour===hourOf(start)) hours.pop();
    const bounds=[start,hourOf(start)+HOUR];
    hours.push(...db.all(`SELECT ? AS hour,bucket,count(*) samples,sum(used) used,sum(resets) resets,0 switches,0 drops
      FROM codexSamples WHERE at>=? AND at<? GROUP BY bucket`,[hourOf(start),...bounds]));
    const counts=db.get(`SELECT sum(kind='switch') switches,sum(kind='drop') drops FROM codexEvents WHERE at>=? AND at<?`,bounds);
    if (counts.switches || counts.drops) hours.push({hour:hourOf(start),bucket:'events',...counts});
  }
  const args=[detail,now,page*50];
  const rows=view==='samples'
    ? db.all('SELECT * FROM codexSamples WHERE at BETWEEN ? AND ? ORDER BY at DESC,rowid DESC LIMIT 51 OFFSET ?',args)
      .map(row=>({...row,account:label(row.account)}))
    : db.all('SELECT at,kind,data FROM codexEvents WHERE at BETWEEN ? AND ? ORDER BY at DESC,id DESC LIMIT 51 OFFSET ?',args)
      .map(({at,kind,data})=>{
        const e=JSON.parse(data);
        return {at,kind,...e,account:label(e.account),from:label(e.from),to:label(e.to)};
      });
  return {hours,rows:rows.slice(0,50),more:rows.length>50,
    forecast:{session:forecast(active,'session',now),weekly:forecast(active,'weekly',now)}};
}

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
