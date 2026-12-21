import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { costParts } from 'open-sse/providers/pricing.js';
import { buildProviderAliases, normalizedPricingModel, resolveUsagePrice } from 'open-sse/providers/usagePricing.js';
import { getCatalogPricing } from 'open-sse/providers/catalogOverride.js';
import { readDiscount } from '@/shared/services/cacheSavings.js';

const periods=['today','24h','7d','30d','60d','all'];
function cutoff(period) {
  if(!periods.includes(period)) throw Error('Invalid period');
  if(period==='all') return '';
  if(period==='24h') return new Date(Date.now()-86400000).toISOString();
  const date=new Date();
  date.setHours(0,0,0,0);
  if(period!=='today') date.setDate(date.getDate()-parseInt(period,10)+1);
  return date.toISOString();
}

function counters(day,r) {
  const key=`${r.model}|${r.provider}`;
  const targets=[day?.byProvider?.[r.provider],day?.byModel?.[key],
    day?.byApiKey?.[`${r.apiKey||'local-no-key'}|${key}`],day?.byEndpoint?.[`${r.endpoint||'Unknown'}|${key}`]];
  if(r.connectionId) targets.push(day?.byAccount?.[r.connectionId]);
  return targets;
}

// Validate every candidate before writing. A price change must never silently
// reprice an existing charge, even if the currently synced catalog differs.
async function plan(db,period) {
  const report={splits:0,adjustments:0,skipped:0,delta:0,models:[],more:false};
  const hash=createHash('sha256').update(period);
  const changes=[],models=new Map(),rates=new Map(),days=new Map();
  const readDay=db.prepare('SELECT data FROM usageDaily WHERE dateKey=?');
  const prices=scope=>Object.fromEntries(db.prepare('SELECT key,value FROM kv WHERE scope=?').all(scope).map(r=>[r.key,JSON.parse(r.value)]));
  const manual=prices('pricing'),automatic=prices('pricingAuto');
  const aliases=buildProviderAliases(automatic.openrouter||{});
  for(const [provider,values] of Object.entries(aliases)) automatic[provider]={...automatic[provider],...values};
  const query=db.prepare(`SELECT id,timestamp,provider,model,connectionId,apiKey,endpoint,cost,tokens,meta,promptTokens,completionTokens
    FROM usageHistory WHERE timestamp>=? AND id>? AND status IN ('ok','success') AND (promptTokens>0 OR completionTokens>0)
    AND (meta IS NULL OR meta NOT LIKE '%"parts"%') ORDER BY id LIMIT 500`);
  const start=cutoff(period);
  let id=0;
  for(;;) {
    const batch=query.all(start,id);
    if(!batch.length) break;
    for(const r of batch) {
      id=r.id;
      const tokens=JSON.parse(r.tokens||'{}')||{},meta=JSON.parse(r.meta||'{}')||{};
      if(meta.parts || !r.model || !r.provider) continue;
      const key=JSON.stringify([r.provider,r.model,tokens.service_tier]);
      const custom=manual[r.provider]||{};
      if(!rates.has(key)) rates.set(key,resolveUsagePrice({provider:r.provider,model:r.model,tier:tokens.service_tier,
        manual:custom,automatic:automatic[r.provider],catalog:getCatalogPricing}));
      const rate=rates.get(key);
      const parts=costParts(tokens,rate,r.timestamp);
      if(parts?.total===0 && rate.input===0 && rate.output===0) continue;
      const name=`${r.provider}/${r.model}`;
      if(!models.has(name)) models.set(name,{name,splits:0,adjustments:0,skipped:0,delta:0});
      const summary=models.get(name);
      const base=normalizedPricingModel(r.model);
      const input=tokens.prompt_tokens??tokens.input_tokens??0,output=tokens.completion_tokens??tokens.output_tokens??0;
      const cached=tokens.cached_tokens??tokens.cache_read_input_tokens??0;
      const date=new Date(r.timestamp);
      const day=[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
      if(!days.has(day)) days.set(day,JSON.parse(readDay.get(day)?.data||'null'));
      const delta=r.cost===0 ? parts?.total : 0;
      if(!parts?.total || !Number.isFinite(r.cost) || ![input,output,cached,tokens.cache_creation_input_tokens??0,tokens.reasoning_tokens??0].every(n=>Number.isSafeInteger(n)&&n>=0) || input!==r.promptTokens || output!==r.completionTokens || cached+(tokens.cache_creation_input_tokens||0)>input ||
          (r.cost!==0 && Math.abs(parts.total-r.cost)>1e-9) ||
          (r.cost===0 && (r.provider!=='codex' || (base!=='gpt-6.3-astra' && !rate.imageInput) || custom[r.model] || custom[base])) ||
          counters(days.get(day),r).some(c=>!Number.isFinite(c?.cost))) {
        summary.skipped++;report.skipped++;continue;
      }
      if(changes.length>=5000) {report.more=true;break;}
      const kind=delta?'adjustments':'splits';
      summary[kind]++;report[kind]++;summary.delta+=delta;report.delta+=delta;
      hash.update(JSON.stringify([r.id,r.timestamp,r.provider,r.model,r.cost,parts]));
      changes.push({r,day,parts,delta,meta:JSON.stringify({...meta,parts,discount:readDiscount(tokens,rate,r.timestamp)})});
    }
    if(report.more || batch.length<500) break;
    await setImmediate();
  }
  report.models=[...models.values()];
  report.preview=hash.digest('hex');
  return {report,changes};
}

export async function recalculate(file,period,preview) {
  const {DatabaseSync,backup}=await import('node:sqlite');
  const db=new DatabaseSync(file,{readOnly:!preview});
  try {
    const {report,changes}=await plan(db,period);
    if(!preview) return report;
    if(report.preview!==preview || !changes.length) throw Error('Preview changed');
    const dir=mkdtempSync(join(dirname(file),'pre-cost-'));
    const destination=join(dir,'data.sqlite');
    // On Windows an idle event loop can delay native backup completion until
    // the next timer fires, especially for consecutive backups.
    const wake=process.platform==='win32' ? setInterval(()=>{},50) : null;
    try {await backup(db,destination);} finally {clearInterval(wake);}
    const check=new DatabaseSync(destination,{readOnly:true});
    try {
      if(check.prepare('PRAGMA quick_check').get().quick_check!=='ok') throw Error('Backup verification failed');
    } finally {check.close();}
    db.exec('BEGIN IMMEDIATE');
    // Reload daily totals after the online backup to preserve concurrent usage.
    const days=new Map(),getDay=db.prepare('SELECT data FROM usageDaily WHERE dateKey=?');
    const update=db.prepare(`UPDATE usageHistory SET cost=?,meta=? WHERE id=? AND cost=? AND meta IS ? AND tokens IS ?
      AND timestamp=? AND model=? AND provider=? AND connectionId IS ? AND apiKey IS ? AND endpoint IS ?`);
    for(const {r,day,parts,delta,meta} of changes) {
      if(!days.has(day)) days.set(day,JSON.parse(getDay.get(day)?.data||'null'));
      const data=days.get(day);
      if(update.run(r.cost+delta,meta,r.id,r.cost,r.meta,r.tokens,r.timestamp,r.model,r.provider,r.connectionId,r.apiKey,r.endpoint).changes!==1) throw Error('Preview changed');
      data.cost+=delta;
      for(const c of counters(data,r)) {
        if(!Number.isFinite(c?.cost)) throw Error('Preview changed');
        c.cost+=delta;
        for(const field of ['inputCost','cachedCost','outputCost']) c[field]=(c[field]||0)+parts[field];
      }
    }
    const save=db.prepare('UPDATE usageDaily SET data=? WHERE dateKey=?');
    for(const [key,data] of days) if(save.run(JSON.stringify(data),key).changes!==1) throw Error('Preview changed');
    db.exec('COMMIT');
    return {...report,backup:basename(dir)};
  } finally {db.close();}
}
