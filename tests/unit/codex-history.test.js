import {it,expect} from 'vitest';
import {createNodeSqliteAdapter} from '@/lib/db/adapters/nodeSqliteAdapter.js';
import {TABLES,buildCreateTableSql} from '@/lib/db/schema.js';
import {recordQuota,pruneHistory} from '@/lib/db/repos/codexHistory.js';

const now=Date.now(), day=86400000;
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
