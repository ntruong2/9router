import { getAdapter } from '@/lib/db/driver';
import { DATA_FILE } from '@/lib/db/paths';
import { getDashboardAuthSession } from '@/lib/auth/dashboardSession';
import { recalculate } from '@/lib/db/recalculate';

export const runtime='nodejs';
let busy=false;

export async function POST(request) {
  const fail=(error,status)=>Response.json({error},{status});
  const site=request.headers.get('sec-fetch-site');
  if(request.headers.get('x-usage-preview')!=='1' || (site && site!=='same-origin')) return fail('Invalid origin',403);
  const session=await getDashboardAuthSession(request.cookies.get('auth_token')?.value);
  if(session?.authenticated!==true) return fail('Sign in to the dashboard to review costs.',401);
  const body=await request.json().catch(()=>null);
  if(!['preview','apply'].includes(body?.action) || !['24h','today','7d','30d','60d','all'].includes(body.period)) return fail('Invalid request',400);
  if(busy) return fail('A cost review is already running.',409);
  busy=true;
  let streaming=false;
  try {
    const apply=body.action==='apply';
    if(apply && !/^[a-f0-9]{64}$/.test(body.preview||'')) return fail('Preview required.',400);
    if(apply && body.confirm!==true) return fail('Confirm the preview before applying.',400);
    const db=await getAdapter();
    if(!['node:sqlite','better-sqlite3'].includes(db.driver) || !process.getBuiltinModule?.('node:sqlite')?.backup) return fail('Requires native SQLite with online backup support.',503);
    const all=body.all===true;
    if(all && apply) {
      const encoder=new TextEncoder();
      const abort=new AbortController();
      const signal=AbortSignal.any([request.signal,abort.signal]);
      const stream=new ReadableStream({
        async start(controller) {
          const send=data=>{if(!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(data)+'\n'));};
          try {
            const report=await recalculate(DATA_FILE,body.period,body.preview,{all,progress:send,signal});
            send({report});
          } catch(error) {
            send({error:error.message==='Preview changed'?'Usage changed. Preview again.':'Processing stopped. Check the backup and preview remaining usage.'});
          } finally {
            busy=false;
            if(!abort.signal.aborted) controller.close();
          }
        },
        cancel(){abort.abort();}
      });
      streaming=true;
      return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'}});
    }
    const report=await recalculate(DATA_FILE,body.period,apply?body.preview:null,{all});
    return Response.json(report,{headers:{'Cache-Control':'no-store'}});
  } catch(error) {
    if(error.message==='Preview changed') return fail('Usage changed. Preview again before applying.',409);
    return fail('Cost review failed. Check database access and backup storage.',500);
  } finally {if(!streaming) busy=false;}
}
