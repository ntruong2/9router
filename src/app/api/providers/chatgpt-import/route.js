import { getAdapter } from '@/lib/db/driver.js';
import { getProviderConnections } from '@/lib/localDb';
import { importQueue } from '@/lib/oauth/chatgptImportQueue.js';

async function handle(command) {
  try {
    const [db, codex, plans] = await Promise.all([getAdapter(), getProviderConnections({provider:'codex'}), getProviderConnections({provider:'chatgpt'})]);
    const queue = importQueue(db, [...codex,...plans], command);
    return Response.json(queue, {headers:{'Cache-Control':'no-store'}});
  } catch (error) {
    return Response.json({error:error.status === 409 ? error.message : 'Unable to load or update the import list.'}, {status:error.status || 400});
  }
}

export function GET() { return handle(); }
export async function POST(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return new Response(null,{status:415});
  return handle(await request.json().catch(() => ({})));
}
