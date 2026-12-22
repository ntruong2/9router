import { catalogPriceVersion, getCatalogPricing } from 'open-sse/providers/catalogOverride.js';
import { usageRateSnapshot } from './pricingRepo.js';
import { parseJson } from '../helpers/jsonCol.js';

// Shared across Next route bundles, never across adapters. SQLite temp objects
// are private to the connection and roll back with the operation they track.
const caches = globalThis[Symbol.for('9router.usageCache')] ??= new WeakMap();
// Conservative retention budget, including strings and object overhead.
const LIMIT = 96 * 1024 * 1024;
const columns = 'id,timestamp,provider,model,connectionId,apiKey,endpoint,meta,tokens,promptTokens,completionTokens,cost';
const zero = 'cost=0 AND (promptTokens>0 OR completionTokens>0)';

function install(db) {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS usage_revision (revision INTEGER);
    INSERT INTO usage_revision SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM usage_revision);`);
  for (const [table, events] of [['usageHistory',['UPDATE','DELETE']], ['kv',['INSERT','UPDATE','DELETE']]]) {
    for (const event of events) {
      const scope = event === 'DELETE' ? 'OLD' : 'NEW';
      const condition = table === 'kv' ? `WHEN ${scope}.scope IN ('pricing','pricingAuto')` : '';
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS usage_revision_${table}_${event}
        AFTER ${event} ON main.${table} ${condition} BEGIN UPDATE usage_revision SET revision=revision+1; END;`);
    }
  }
  // Explicitly restored IDs can land below the high-water mark.
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS usage_revision_restore BEFORE INSERT ON main.usageHistory
    WHEN NEW.id != -1 AND NEW.id <= (SELECT max(id) FROM usageHistory)
    BEGIN UPDATE usage_revision SET revision=revision+1; END;`);
}

function revision(db) {
  if (db.driver === 'sql.js') return null; // export() recreates the connection
  try {
    if (!caches.has(db)) install(db);
    const local = db.get('SELECT revision FROM usage_revision').revision;
    return `${local}:${db.get('PRAGMA data_version').data_version}`;
  } catch {
    return null; // unsupported/read-only adapters: use uncached reports
  }
}

function compact(row) {
  const {meta, tokens:rawTokens, ...fields} = row;
  const tokens = parseJson(rawTokens,{}) || {};
  const parts = parseJson(meta,{})?.parts;
  return {...fields, parts, tokens: {
    prompt_tokens: tokens.prompt_tokens ?? tokens.input_tokens,
    completion_tokens: tokens.completion_tokens ?? tokens.output_tokens,
    cached_tokens: tokens.cached_tokens ?? tokens.cache_read_input_tokens,
    image_input_tokens: tokens.image_input_tokens, cached_image_tokens: tokens.cached_image_tokens,
    service_tier: tokens.service_tier,
  }};
}

// Cursor over the timestamp index. Keep raw JSON alive for only one page.
function* range(db, start, end, high, onlyZero) {
  let timestamp=start, id=-1;
  for (;;) {
    const page=db.all(`SELECT ${columns} FROM usageHistory WHERE ${onlyZero ? zero+' AND' : ''}
      (timestamp,id) > (?,?) AND timestamp < ? AND id<=? ORDER BY timestamp,id LIMIT 1024`,
      [timestamp,id,end,high]);
    yield* page;
    if (page.length < 1024) return;
    ({timestamp,id}=page.at(-1));
  }
}

function adjust(row, rateFor, estimateImage) {
  if (row.cost || !row.provider || !row.model || (row.parts && !row.parts.unknownPrices) ||
      !(row.promptTokens > 0 || row.completionTokens > 0)) return;
  const rate = rateFor(row.provider,row.model,row.tokens.service_tier);
  if (rate && !rate.input && !rate.output && !rate.cached && !rate.cache_creation) return;
  return {estimate:estimateImage(row,rate),image:rate?.imageInput!=null,count:1};
}

// One key's rows with the same price adjustments as the shared report, uncached.
export function usageRowsForKey(db, start, apiKey, estimateImage) {
  let rateFor;
  return db.all(`SELECT ${columns} FROM usageHistory WHERE apiKey=? AND timestamp>=? ORDER BY timestamp,id`,[apiKey,start])
    .map(raw => {
      const row = compact(raw);
      row.adjustment = adjust(row,(...args) => (rateFor ??= usageRateSnapshot(db,getCatalogPricing))(...args),estimateImage);
      return row;
    });
}

// Keep full counters only for the recent lastUsed overlay and sliding windows.
// Older days retain grouped adjustments, not one record per request.
export function usageWindow(db, start, dayKey, estimateImage, limit=LIMIT) {
  const version = revision(db);
  const catalog = catalogPriceVersion();
  const recent = new Date(Date.now()-2*86400000);
  recent.setHours(0,0,0,0);
  const boundary = recent.toISOString();
  const from = start.toISOString() < boundary ? start.toISOString() : boundary;
  let state = caches.get(db);
  if (!state || version == null || version !== state.version || catalog !== state.catalog || boundary < state.boundary) {
    state = {version,catalog,boundary,from:boundary,id:0,days:new Map(),recent:[],bytes:0,rates:new Map()};
  }
  // Never publish partially updated counters on an exception.
  caches.delete(db);
  if (boundary > state.boundary) {
    state.recent = state.recent.filter(row => {
      if (row.timestamp >= boundary) return true;
      state.bytes -= row.retainedBytes;
      return false;
    });
    state.boundary = boundary;
  }
  const high = db.get('SELECT max(id) AS id FROM usageHistory')?.id ?? 0;
  let lookup;
  function rateFor(provider, model, tier) {
    const rateKey = JSON.stringify([provider,model,tier]);
    if (!state.rates.has(rateKey)) {
      lookup ??= usageRateSnapshot(db,getCatalogPricing);
      state.rates.set(rateKey,lookup(provider,model,tier));
      state.bytes += 512 + 2*(rateKey.length + JSON.stringify(state.rates.get(rateKey) ?? null).length);
    }
    return state.rates.get(rateKey);
  }
  const adjustmentFor = row => adjust(row,rateFor,estimateImage);
  function add(raw) {
    const row = compact(raw);
    const adjustment = adjustmentFor(row);
    if (raw.timestamp >= boundary && state.bytes <= limit) {
      row.adjustment = adjustment;
      row.retainedBytes = 1024 + 2 * (raw.tokens?.length || 0) + 2 * (raw.meta?.length || 0) +
        2 * ((row.provider?.length || 0) + (row.model?.length || 0) + (row.connectionId?.length || 0) +
          (row.apiKey?.length || 0) + (row.endpoint?.length || 0));
      state.bytes += row.retainedBytes;
      state.recent.push(row);
    }
    if (!adjustment) return;
    const {estimate}=adjustment;
    if (!estimate && row.parts && (!adjustment.image || row.parts.missingTokenDetails)) return;
    const date = dayKey(row.timestamp);
    if (!state.days.has(date)) state.days.set(date,new Map());
    const groups = state.days.get(date);
    const {provider,model,connectionId,apiKey,endpoint,parts} = row;
    const key = JSON.stringify([provider,model,connectionId,apiKey,endpoint,!!parts,!!parts?.missingTokenDetails,!!estimate]);
    const group = groups.get(key);
    if (!group) {
      groups.set(key,{provider,model,connectionId,apiKey,endpoint,parts,...adjustment,estimate:estimate && {...estimate}});
      state.bytes += 768 + 4*key.length;
    } else {
      group.count++;
      if (estimate) for (const field of Object.keys(estimate)) group.estimate[field]+=estimate[field];
    }
  }
  if (from < state.from) {
    for (const row of range(db,from,state.from,high,true)) add(row);
  }
  if (high > state.id) {
    if (state.id === 0) {
      for (const row of range(db,boundary,'9999-12-31',high,false)) add(row);
    } else {
      let cursor=state.id;
      while (cursor<high) {
        const page=db.all(`SELECT ${columns} FROM usageHistory WHERE id>? AND id<=? AND timestamp>=?
          AND (timestamp>=? OR (${zero})) ORDER BY id LIMIT 1024`,[cursor,high,state.from,boundary]);
        for (const row of page) add(row);
        if (page.length<1024) break;
        cursor=page.at(-1).id;
      }
    }
  }
  state.id = high;
  if (from < state.from) state.from = from;
  if (state.bytes > limit) {
    // Over budget: stream recent rows for this report and release them immediately.
    state.recent = { *[Symbol.iterator]() {
      for (const raw of range(db,boundary,'9999-12-31',high,false)) {
        const row=compact(raw);
        row.adjustment=adjustmentFor(row);
        yield row;
      }
    }};
  } else if (version != null) caches.set(db,state);
  return state;
}
