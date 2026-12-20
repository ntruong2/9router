import { forecastQuota, getConnectionQuotaHealth, getRecommendedConnection, matchQuotaRows, resetPriority } from './smartQuota.js';

const attempts = globalThis[Symbol.for('9router.attemptsByModel')] ||= new Map();
const overloads = globalThis[Symbol.for('9router.overloads')] ||= new Map();
const key = (provider,model,id) => JSON.stringify([provider,model,id]);
function put(map,id,value) {
  map.delete(id);
  map.set(id,value);
  if (map.size > 4096) map.delete(map.keys().next().value);
}

export function observeAttempt(provider,model,id,{status,ms},now=Date.now()) {
  if (status === 499 || !id || !model || (status >= 400 && status < 500 && status !== 429)) return;
  const k = key(provider,model,id);
  const samples = attempts.get(k) || [];
  samples.push({now,error:status>=400,ms});
  put(attempts,k,samples.slice(-16));
  if (status !== 429 && status !== 503) return;
  const state = overloads.get(id) || {times:[]};
  state.times = [...state.times.filter(t=>now-t<60000),now].slice(-3);
  if (state.times.length===3) state.reducedAt=now;
  put(overloads,id,state);
}

export function adaptiveLimit(id,cap,now=Date.now()) {
  const since = overloads.get(id)?.reducedAt;
  if (since == null || !Number.isFinite(cap)) return cap;
  return Math.min(cap,Math.max(1,Math.floor(cap/2)) + Math.max(0,Math.floor((now-since)/60000)));
}

export function quotaEstimates(history,now=Date.now()) {
  const result = {};
  for (const {key} of history.at(-1)?.quotas || []) {
    if (!key || Object.hasOwn(Object.prototype,key)) continue;
    const forecast = forecastQuota(history.map(s=>({fetchedAt:s.fetchedAt,quotas:s.quotas?.filter(q=>q.key===key)})),null,now);
    if (forecast) result[key]=Date.parse(forecast.estimatedAt);
  }
  return result;
}

function quota(connection,model,now) {
  const rows = matchQuotaRows(connection.smartQuotaSnapshot,model,connection.provider);
  const health = getConnectionQuotaHealth({...connection, smartQuotaSnapshot:{...connection.smartQuotaSnapshot,quotas:rows}},now);
  return {rows,health,reset:resetPriority(rows,now)};
}

export function reliability(connection,model,now=Date.now(),bucketModel=model) {
  const samples = attempts.get(key(connection.provider,model,connection.id))?.filter(s=>now-s.now<900000);
  if (!samples || samples.length < 3) return null;
  const times = samples.map(s=>s.ms).filter(t=>Number.isFinite(t) && t>0).sort((a,b)=>a-b);
  const failed = samples.filter(s=>s.error).length / samples.length;
  if (times.length<3 && failed<0.5) return null;
  const median = times[Math.floor(times.length/2)] ?? 10000;
  const spread = times.length ? times.at(-1)-times[0] : 10000;
  const {health} = quota(connection,bucketModel,now);
  return Math.round(50*(1-failed) + 20*Math.max(0,1-median/10000) +
    10*Math.max(0,1-spread/10000) + (health.eligible ? health.remainingPercentage/5 : 0));
}

function nearDepletion(connection,rows,now) {
  return rows.some(row=>{
    const eta=connection.quotaEst?.[row.key];
    const reset=Date.parse(row.resetAt);
    return Number.isFinite(eta) && eta<=now+3600000 && reset>now && eta<reset;
  });
}

// Apply after the latency tie break so it cannot reselect a short-lived window.
export function preferRunway(selected,candidates,model,now) {
  if (!selected?.quotaEst || candidates.length<2) return selected;
  const current=quota(selected,model,now);
  if (current.health.stale || !nearDepletion(selected,current.rows,now)) return selected;
  const alternatives=candidates.filter(c=>{
    const {rows,health}=quota(c,model,now);
    return health.eligible && health.remainingPercentage>10 && rows.length>=2 &&
      rows.every(row=>Date.parse(row.resetAt)>now) && !nearDepletion(c,rows,now);
  });
  // Repository priority is an ordinal, normally unique. Keep its order among healthy peers.
  const best=alternatives.reduce((p,c)=>Math.min(p,c.priority||999),Infinity);
  return getRecommendedConnection(alternatives.filter(c=>(c.priority||999)===best),now,model,'codex') || selected;
}

export function chooseShared(candidates,baseline,counts,model,requestedModel,now) {
  const target = quota(baseline,model,now);
  let best = baseline, top = 59;
  for (const c of candidates) {
    if (counts.get(c.id)!==1 || (c.priority||999)!==(baseline.priority||999)) continue;
    const {rows,health,reset} = quota(c,model,now);
    if (!health.eligible || health.remainingPercentage<=10 || reset!==target.reset || rows.length<2 ||
        rows.some(row=>c.quotaEst?.[row.key]<=now+3600000)) continue;
    const score = reliability(c,requestedModel,now,model);
    if (score>top) { best=c; top=score; }
  }
  return best;
}

export function healthRows(connections,settings,active,now=Date.now()) {
  const byId = new Map(connections.map(c=>[c.id,c]));
  const rows=[];
  for (const k of attempts.keys()) {
    const [provider,model,id]=JSON.parse(k);
    const c=byId.get(id);
    if (!c || c.provider!==provider || now-attempts.get(k).at(-1).now>=900000) continue;
    const cap=accountLimit(settings,provider,id,now);
    const estimates=matchQuotaRows(c.smartQuotaSnapshot,model,provider).map(q=>c.quotaEst?.[q.key]).filter(t=>t>now);
    rows.push({connectionId:id,email:c.email,account:c.name||c.email||id.slice(0,8),provider,model,score:reliability(c,model,now),
      active:active.get(id)||0,limit:Number.isFinite(cap)?cap:null,minutes:estimates.length?Math.ceil((Math.min(...estimates)-now)/60000):null});
  }
  return rows.reverse().slice(0,100);
}

export function accountLimit(settings,provider,id,now) {
  const configured = settings.sessionMaxConcurrent?.[provider];
  const enabled = settings.adaptiveConcurrency?.[provider]===true;
  const cap = Number.isInteger(configured) && configured>=1 ? configured :
    enabled && configured===undefined ? 2 : Infinity;
  return enabled ? adaptiveLimit(id,cap,now) : cap;
}
