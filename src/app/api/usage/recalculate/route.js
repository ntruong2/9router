import { getAdapter } from '@/lib/db/driver';
import { DATA_FILE } from '@/lib/db/paths';
import { verifyDashboardPassword } from '@/lib/auth/dashboardSession';
import { recalculate } from '@/lib/db/recalculate';

export const runtime='nodejs';
let busy=false;

export async function POST(request) {
  const fail=(error,status)=>Response.json({error},{status});
  if(request.headers.get('x-usage-preview')!=='1' || request.headers.get('sec-fetch-site')==='cross-site') return fail('Invalid origin',403);
  const body=await request.json().catch(()=>null);
  if(!['preview','apply'].includes(body?.action) || !['24h','today','7d','30d','60d','all'].includes(body.period)) return fail('Invalid request',400);
  if(busy) return fail('A cost review is already running.',409);
  busy=true;
  try {
    const apply=body.action==='apply';
    if(apply && !/^[a-f0-9]{64}$/.test(body.preview||'')) return fail('Preview required.',400);
    if(apply && !await verifyDashboardPassword(body.password)) return fail('Incorrect dashboard password.',403);
    const db=await getAdapter();
    if(!['node:sqlite','better-sqlite3'].includes(db.driver) || !process.getBuiltinModule?.('node:sqlite')?.backup) return fail('Requires native SQLite with online backup support.',503);
    const report=await recalculate(DATA_FILE,body.period,apply?body.preview:null);
    return Response.json(report,{headers:{'Cache-Control':'no-store'}});
  } catch(error) {
    if(error.message==='Preview changed') return fail('Usage changed. Preview again before applying.',409);
    return fail('Cost review failed. Check database access and backup storage.',500);
  } finally {busy=false;}
}
