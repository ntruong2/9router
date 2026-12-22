import {it,expect,vi} from 'vitest';
import {getCodexUsage} from '../../open-sse/services/usage/codex.js';
vi.mock('../../open-sse/utils/proxyFetch.js',()=>({proxyAwareFetch:async()=>Response.json({rate_limit:{primary_window:{},secondary_window:{used_percent:0}},review_rate_limit:{primary_window:{used_percent:'invalid'}}})}));
import {createNodeSqliteAdapter} from '@/lib/db/adapters/nodeSqliteAdapter.js';
import {TABLES,buildCreateTableSql} from '@/lib/db/schema.js';
import {recordQuota,pruneHistory,readHistory} from '@/lib/db/repos/codexHistory.js';

const now=Date.now(), day=86400000;
it('keeps explicit zero usage but never invents a full bucket for missing or invalid percentages',async()=>{
  const {quotas}=await getCodexUsage('fake');
  expect(Object.keys(quotas)).toEqual(['weekly']);
  expect(quotas.weekly.remaining).toBe(100);
});
it('requires a new observation after remaining quota increases',async()=>{
  const db=await database();
  try {
    const samples=[sample(-30,80),sample(-10,30),sample(0,60)];
    const acc={provider:'codex',id:'a',smartQuotaHistory:samples,smartQuotaSnapshot:samples.at(-1)};
    expect(readHistory(db,'24h',[acc],now).forecast.session.covered).toBe(0);
  } finally {db.close();}
});
it('shows coverage separately from risk and excludes expired or stale windows',async()=>{
  const db=await database();
  const accounts=['private','idle','stale'].map((id,i)=>{
    const smartQuotaHistory=[sample(-30,80),sample(i===2?-20:0,i===1?80:20)];
    return {id,provider:'codex',smartQuotaHistory,smartQuotaSnapshot:smartQuotaHistory[1]};
  });
  try {
    recordQuota(db,'private',sample(0,20),now);
    const result=readHistory(db,'24h',accounts,now);
    expect(result.forecast.session).toMatchObject({enabled:3,covered:2,atRisk:1});
    expect(result.forecast.weekly.covered).toBe(0);
    expect(result.hours[0].samples).toBe(1);
    expect(JSON.stringify(result)).not.toContain('private');
    expect(readHistory(db,'30d',accounts,now+8*day).hours).toHaveLength(1);
    expect(readHistory(db,'7d',accounts,now+8*day).hours).toHaveLength(0);
  } finally { db.close(); }
});
it('rejects unsupported periods before accessing the database',async()=>{
  const {GET}=await import('@/app/api/usage/codex-history/route.js');
  expect((await GET(new Request('http://localhost/api/usage/codex-history?period=all'))).status).toBe(400);
});
const at=m=>new Date(now+m*60000).toISOString();
const sample=(m,value,end=60)=>({fetchedAt:at(m),quotas:[{key:'session',remainingPercentage:value,resetAt:at(end)}]});
async function database(){
  const db=await createNodeSqliteAdapter(':memory:');
  for(const [name,table] of Object.entries(TABLES)) if(name.startsWith('codex')){
    db.exec(buildCreateTableSql(name,table));
    for(const sql of table.indexes||[]) db.exec(sql);
  }
  return db;
}
it('counts a reset separately, ignores duplicates and expires detail before totals',async()=>{
  const db=await database();
  try {
    for(const s of [sample(-10,80,-3),sample(-5,60,-3),sample(-5,60,-3),sample(0,100)]) recordQuota(db,'private',s,now);
    const totals=()=>db.get('SELECT sum(used) used,sum(resets) resets,sum(samples) n FROM codexHours');
    expect(totals()).toMatchObject({used:20,resets:1,n:3});
    expect(JSON.stringify(db.all('SELECT * FROM codexSamples'))).not.toContain('private');
    pruneHistory(db,now+8*day);
    expect(db.all('SELECT * FROM codexSamples')).toHaveLength(0);
    expect(totals().n).toBe(3);
    pruneHistory(db,now+31*day);
    expect(totals().n).toBeNull();
  } finally { db.close(); }
});
it('names accounts that were turned off without counting them in the forecast',async()=>{
  const db=await database();
  try {
    recordQuota(db,'off-id',sample(0,20),now);
    const result=readHistory(db,'24h',[{id:'off-id',provider:'codex',name:'Old account',isActive:false}],now,'samples');
    expect(result.rows[0].account).toBe('Old account');
    expect(result.forecast.session.enabled).toBe(0);
  } finally { db.close(); }
});
