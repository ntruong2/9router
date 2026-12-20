// Run on the database host with the same TZ as 9Router; preview by default.
// node scripts/repair-usage-costs.mjs /path/to/data.sqlite [--apply]
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { costParts } from '../open-sse/providers/pricing.js';
import { buildProviderAliases, normalizedPricingModel, resolveUsagePrice } from '../open-sse/providers/usagePricing.js';
import { readDiscount } from '../src/shared/services/cacheSavings.js';

function dayKey(timestamp) {
  const date=new Date(timestamp);
  return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(v=>String(v).padStart(2,'0')).join('-');
}

function snapshot(file) {
  const backup=join(mkdtempSync(join(dirname(file),'pre-cost-')),'data.sqlite');
  const reader=new DatabaseSync(file,{readOnly:true});
  try { reader.prepare('VACUUM INTO ?').run(backup); } finally { reader.close(); }
  const check=new DatabaseSync(backup,{readOnly:true});
  try {
    if(check.prepare('PRAGMA quick_check').get().quick_check!=='ok') throw Error('Backup verification failed');
  } finally { check.close(); }
  return backup;
}

export function repair(file,apply=false) {
  if(!file || !existsSync(file)) throw Error('Provide an existing 9Router SQLite database');
  const db=new DatabaseSync(file,{readOnly:!apply});
  const report={apply,rows:0,delta:0,skipped:0};
  try {
    // Hold off writers until the verified snapshot and both sets of writes finish.
    db.exec(apply?'BEGIN IMMEDIATE':'BEGIN');
    const getRates=db.prepare('SELECT value FROM kv WHERE scope=? AND key=?');
    const load=(scope,key)=>JSON.parse(getRates.get(scope,key)?.value||'{}');
    const manual=load('pricing','codex');
    const automatic={...load('pricingAuto','codex'),...buildProviderAliases(load('pricingAuto','openrouter')).codex};
    const catalogPath=join(dirname(file),'..','model-catalog.json');
    const prices=existsSync(catalogPath)?JSON.parse(readFileSync(catalogPath,'utf8')).prices:{};
    const catalog=(provider,model)=>prices?.[`${provider}:${model.toLowerCase()}`];
    const days=new Map();
    const changes=[];
    const getDay=db.prepare('SELECT data FROM usageDaily WHERE dateKey=?');
    const candidates=db.prepare(`SELECT id,timestamp,model,connectionId,apiKey,endpoint,tokens,meta FROM usageHistory
      WHERE provider='codex' AND cost=0 AND status IN ('ok','success')
      AND (model LIKE 'gpt-6.3-astra%' OR model LIKE 'gpt-image-%')`);
    for(const row of candidates.iterate()) {
      const tokens=JSON.parse(row.tokens||'{}');
      const meta=JSON.parse(row.meta||'{}')||{};
      const rate=resolveUsagePrice({provider:'codex',model:row.model,tier:tokens.service_tier,manual,automatic,catalog});
      const parts=costParts(tokens,rate,row.timestamp);
      // Do not reinterpret historical custom pricing or rewrite previously priced entries.
      if(!parts?.total || manual[row.model] || manual[normalizedPricingModel(row.model)] || meta.parts) {
        report.skipped++;
        continue;
      }
      const day=dayKey(row.timestamp);
      if(!days.has(day)) days.set(day,JSON.parse(getDay.get(day)?.data||'null'));
      const data=days.get(day);
      const key=`${row.model}|codex`;
      const counters=[data,data?.byProvider?.codex,data?.byModel?.[key],
        data?.byApiKey?.[`${row.apiKey||'local-no-key'}|${key}`],
        data?.byEndpoint?.[`${row.endpoint||'Unknown'}|${key}`]];
      if(row.connectionId) counters.push(data?.byAccount?.[row.connectionId]);
      if(counters.some(c=>!Number.isFinite(c?.cost))) throw Error(`Missing daily counter for ${day}, row ${row.id}; check database and TZ`);
      for(const c of counters) {
        c.cost+=parts.total;
        for(const k of ['inputCost','cachedCost','outputCost']) c[k]=(c[k]||0)+parts[k];
      }
      changes.push([parts.total,JSON.stringify({...meta,parts,discount:readDiscount(tokens,rate,row.timestamp)}),row.id]);
      report.rows++;
      report.delta+=parts.total;
    }
    if(apply && changes.length) {
      report.backup=snapshot(file);
      const update=db.prepare('UPDATE usageHistory SET cost=?,meta=? WHERE id=? AND cost=0');
      const updateDay=db.prepare('UPDATE usageDaily SET data=? WHERE dateKey=?');
      for(const args of changes) if(update.run(...args).changes!==1) throw Error('History mismatch');
      for(const [day,data] of days) if(updateDay.run(JSON.stringify(data),day).changes!==1) throw Error('Summary mismatch');
    }
    db.exec('COMMIT');
    return report;
  } finally { db.close(); }
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  console.log(repair(process.argv[2],process.argv[3]==='--apply'));
}
