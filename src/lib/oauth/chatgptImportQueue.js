import { codexImportOptions } from './chatgptCodexImport.js';
import { hasChatGptPlanScope } from 'open-sse/config/chatgpt.js';

const where = "scope='chatgpt' AND key='import'";
const read = db => db.get(`SELECT value FROM kv WHERE ${where}`)?.value;
const conflict = () => { throw Object.assign(new Error('Import changed in another tab. Reload the list.'), {status:409}); };

// Compare the entire previous value: claiming an OAuth link also changes it,
// without forcing the tab that requested the link to reload its revision.
function save(db, before, queue) {
  const value = JSON.stringify(queue);
  const result = before
    ? db.run(`UPDATE kv SET value=? WHERE ${where} AND value=?`, [value, before])
    : db.run("INSERT OR IGNORE INTO kv(scope,key,value) VALUES ('chatgpt','import',?)", [value]);
  if (result.changes !== 1) conflict();
  return value;
}

export function claimImport(db, id, revision) {
  const before = read(db);
  const queue = JSON.parse(before || '{}');
  if (queue.revision !== revision || queue.claimed || !queue.items?.some(i => i.id === id && i.status === 'waiting')) conflict();
  queue.claimed = true;
  const claimed = save(db, before, queue);
  return () => read(db) === claimed;
}

export function importQueue(db, rows, command) {
  const before = read(db);
  const queue = JSON.parse(before || '{"revision":0,"items":[]}');
  const options = codexImportOptions(rows);
  const byId = new Map(options.map(o => [o.id,o]));
  const plans = rows.filter(row => row.provider === 'chatgpt');
  const { action, ids, revision } = command || {};
  if (command && revision !== queue.revision) conflict();
  const waiting = queue.items.find(i => i.status === 'waiting');
  if (action === 'create') {
    if (queue.items.length || !Array.isArray(ids) || !ids.length || ids.some(id => !byId.has(id) || byId.get(id).linked)) {
      throw new Error('Select available Codex accounts.');
    }
    queue.items = [...new Set(ids)].map(id => ({id,status:'pending'}));
  } else if (action === 'clear') {
    queue.items = [];
  } else if (action === 'retry') {
    for (const item of queue.items) if (item.status === 'failed') item.status = 'pending';
  } else if (action === 'skip' || action === 'failed') {
    if (!waiting) conflict();
    waiting.status = action === 'skip' ? 'skipped' : 'failed';
  } else if (command && !['start','sync','pause'].includes(action)) {
    throw new Error('Unknown import action.');
  }
  if (command) {
    for (const item of queue.items) {
      if (item.status === 'done') continue;
      const source = byId.get(item.id);
      // A callback may have saved the connection just before another tab skipped it.
      if (item.status === 'skipped' && !source?.linked) continue;
      if (!source) item.status = 'failed';
      else if (source.linked) {
        const matches = plans.filter(p => p.email?.trim().toLowerCase() === source.email.toLowerCase());
        item.status = matches.length === 1 && hasChatGptPlanScope(matches[0].providerSpecificData?.scopes) ? 'done' : 'failed';
      } else if (item.status === 'waiting') item.status = 'pending';
    }
    if (action === 'start') {
      const next = queue.items.find(i => i.status === 'pending');
      if (next) next.status = 'waiting';
    }
    queue.revision++;
    queue.claimed = false;
    save(db, before, queue);
  }
  return {revision:queue.revision, options, items:queue.items.map(item => ({...item, email:byId.get(item.id)?.email || ''}))};
}
