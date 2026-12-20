import { createHash } from 'node:crypto';
import { getAdapter } from '../driver.js';
import { capture, recordSwitch, reconcileDrops, accountRef } from './codexHistory.js';
import { SESSION_ACCOUNT_PIN_TTL_MS, MAX_SESSION_PINS } from '@/shared/services/sessionAccountPin.js';

const scope = 'sessionPins';
export function pinKey(provider, scopedSession) {
  return createHash('sha256').update(JSON.stringify([provider, scopedSession])).digest('hex');
}

function read(db, key) {
  const row = db.get('SELECT value FROM kv WHERE scope=? AND key=?', [scope,key]);
  return row && JSON.parse(row.value);
}

function write(db, key, pin) {
  db.run('INSERT OR REPLACE INTO kv(scope,key,value) VALUES(?,?,?)', [scope,key,JSON.stringify(pin)]);
}

export async function readPin(key, now, legacyKey=null) {
  const db=await getAdapter();
  let pin=read(db,key);
  if (!pin && legacyKey && legacyKey!==key) db.transaction(()=>{
    pin=read(db,key);
    if (pin) return;
    const old=read(db,legacyKey);
    if (!old || old.clientApp || old.released || old.expiresAt<=now) return;
    pin={...old,clientApp:'OpenCode',samples:[],closedDrops:old.cacheDrops||0,closedChanges:old.changes||[]};
    write(db,key,pin);
    db.run('DELETE FROM kv WHERE scope=? AND key=?',[scope,legacyKey]);
  });
  return pin?.expiresAt > now && !pin.released ? pin.connectionId : null;
}

export async function releasePin(key, connectionId, status, limitKind) {
  const db = await getAdapter();
  db.transaction(() => {
    const pin = read(db,key);
    if (pin && (!connectionId || pin.connectionId === connectionId)) {
      write(db,key,{...pin,released:true,releaseStatus:Number.isInteger(status)?status:null,
        limitKind:['quota','rate'].includes(limitKind)?limitKind:'unknown'});
    }
  });
}

// Only inspect the instruction prefix and tools, never serialize chat history.
function prefixTags(key, body, model, connectionId) {
  const messages = body?.messages ?? body?.input;
  const prefix = [body?.instructions, body?.system];
  if (Array.isArray(messages)) for (const message of messages) {
    if (!['system','developer'].includes(message?.role)) break;
    prefix.push(message.content);
  }
  const system=JSON.stringify(prefix);
  const tools=JSON.stringify(body?.tools);
  return {prefixLength:system.length+(tools?.length||0),tags:{
    model: pinKey(key,model ?? body?.model), account: pinKey(key,connectionId),
    system: hashSerialized(key,system), tools: hashSerialized(key,tools??'null'),
  }};
}

// Preserve the original hash of [key,value] without serializing the prefix twice.
function hashSerialized(key,json) {
  return createHash('sha256').update(`[${JSON.stringify(key)},`).update(json).update(']').digest('hex');
}

// Re-evaluate adjacent samples when overlapping requests finish out of order.
function addSample(pin, sample, reconcile) {
  const samples = pin.samples ||= [];
  if (sample.turn <= (pin.closedTurn || 0)) return;
  samples.push(sample);
  samples.sort((a,b) => a.turn-b.turn);
  reconcile?.(samples);
  pin.closedDrops ??= pin.cacheDrops || 0;
  pin.closedChanges ??= pin.changes || [];
  pin.cacheDrops = pin.closedDrops;
  pin.changes = pin.closedChanges;
  for (let i=1; i<samples.length; i++) {
    const prev = samples[i-1], next = samples[i];
    if (prev.ratio >= 0.8 && next.ratio < 0.5) {
      pin.cacheDrops++;
      pin.changes = Object.keys(next.tags).filter(k => prev.tags[k] !== next.tags[k]);
    }
    if (i === 1 && samples.length > 8) {
      pin.closedDrops = pin.cacheDrops;
      pin.closedChanges = pin.changes;
      pin.closedTurn = next.turn;
    }
  }
  if (samples.length > 8) samples.shift();
  pin.lastCache = samples.at(-1).ratio;
}

export async function savePin(key, provider, connectionId, now, {compact=false,reason,clientApp}={}) {
  const db = await getAdapter();
  let started, turn;
  db.transaction(() => {
    const prev = read(db,key);
    const pin = prev?.expiresAt > now ? prev : {provider, started:now, switches:0, input:0, cached:0};
    if (pin.connectionId && pin.connectionId !== connectionId) pin.switches++;
    started = pin.started;
    turn = pin.turn = (pin.turn || 0) + 1;
    if (provider==='codex' && pin.connectionId && pin.connectionId!==connectionId) {
      capture(db,()=>recordSwitch(db,key,pin,connectionId,now,reason));
    }
    delete pin.releaseStatus;
    delete pin.limitKind;
    if (clientApp) pin.clientApp=clientApp;
    write(db,key,{...pin,released:false,connectionId,updated:now,expiresAt:now+SESSION_ACCOUNT_PIN_TTL_MS});
    // INSERT OR REPLACE gives the latest assignment the newest rowid.
    if (!prev) db.run('DELETE FROM kv WHERE scope=? AND rowid IN (SELECT rowid FROM kv WHERE scope=? ORDER BY rowid DESC LIMIT -1 OFFSET ?)',[scope,scope,MAX_SESSION_PINS]);
  });
  return async (tokens, body, model) => {
    const input = tokens?.prompt_tokens;
    const cached = tokens?.cached_tokens ?? tokens?.cache_read_input_tokens;
    if (!Number.isFinite(input) || input <= 0 || !Number.isFinite(cached) || cached < 0) return;
    const prefix = input >= 4096 ? prefixTags(key,body,model,connectionId) : null;
    db.transaction(() => {
      const pin = read(db,key);
      if (pin?.started !== started) return;
      if (prefix) {
        const sample={turn,tags:prefix.tags,ratio:Math.min(1,cached/input)};
        if (provider==='codex') Object.assign(sample,{at:now,compact:!!compact,ref:accountRef(connectionId),prefixLength:prefix.prefixLength});
        addSample(pin,sample,provider==='codex' && (sample.ratio<0.5 || pin.samples?.at(-1)?.turn>turn)
          ? samples=>capture(db,()=>reconcileDrops(db,key,started,samples,sample)) : undefined);
      }
      pin.input += input;
      pin.cached += Math.min(input,cached);
      db.run('UPDATE kv SET value=? WHERE scope=? AND key=?',[JSON.stringify(pin),scope,key]);
    });
  };
}

export async function listPins(now = Date.now()) {
  const db = await getAdapter();
  return db.all('SELECT key,value FROM kv WHERE scope=? ORDER BY rowid DESC',[scope])
    .flatMap(({key,value})=>{
      const pin = JSON.parse(value);
      if (pin.released || pin.expiresAt <= now) return [];
      return [{session:key.slice(0,12),clientApp:pin.clientApp||null,provider:pin.provider,connectionId:pin.connectionId,
        cacheDrops:pin.cacheDrops || 0,changes:pin.changes || [],lastCache:pin.lastCache ?? null,
        updated:pin.updated,switches:pin.switches,cacheRatio:pin.input ? pin.cached/pin.input : null}];
    });
}
