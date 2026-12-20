import { getAdapter } from '@/lib/db/driver.js';
import { getProviderConnections } from '@/lib/db/repos/connectionsRepo.js';
import { readHistory } from '@/lib/db/repos/codexHistory.js';

export const dynamic='force-dynamic';

// Covered by the dashboard-only /api/usage guard.
export async function GET(request) {
  const params=new URL(request.url).searchParams;
  const period=params.get('period')??'24h';
  const view=params.get('view')??'events';
  const page=Number(params.get('page')??0);
  if (!['24h','7d','30d'].includes(period) || !['samples','events'].includes(view) ||
      !Number.isInteger(page) || page<0 || page>100000) return Response.json({error:'Invalid history query'},{status:400});
  try {
    const db=await getAdapter();
    const accounts=await getProviderConnections({provider:'codex',isActive:true});
    return Response.json(readHistory(db,period,accounts,Date.now(),view,page),{headers:{'Cache-Control':'no-store'}});
  } catch {
    return Response.json({error:'Unable to load Codex history'},{status:500});
  }
}
