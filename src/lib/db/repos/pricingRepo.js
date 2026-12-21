import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { makeKv } from "../helpers/kvStore.js";
import {buildProviderAliases,resolveUsagePrice} from 'open-sse/providers/usagePricing.js';

const pricingKv = makeKv("pricing");
const pricingAutoKv = makeKv("pricingAuto");
const CACHE_TTL_MS = 5000;

let cache = { value: null, expiresAt: 0 };
let autoCache;

// Parse the full catalog once per refresh window, not for each finished request.
async function automaticRates() {
  if (autoCache?.expiresAt>Date.now()) return autoCache.value;
  const value=withOpenRouterAliases(dropNegativeRates(await pricingAutoKv.getAll()));
  autoCache={value,expiresAt:Date.now()+CACHE_TTL_MS};
  return value;
}

// Synced rows are external data: drop negative rates (OpenRouter's -1 dynamic-price sentinel,
// including rows stored before the sync filtered them) so costs can never go negative.
function dropNegativeRates(automaticPricing) {
  const out = {};
  for (const [provider, models] of Object.entries(automaticPricing || {})) {
    if (provider === "_meta" || !models || typeof models !== "object") {
      out[provider] = models;
      continue;
    }
    out[provider] = Object.fromEntries(Object.entries(models).filter(([, rate]) =>
      !["input", "output", "cached", "reasoning", "cache_creation"].some((field) => Number(rate?.[field]) < 0)));
  }
  return out;
}

function withOpenRouterAliases(automaticPricing) {
  const openRouter = automaticPricing.openrouter || {};
  if (!Object.keys(openRouter).length) return automaticPricing;

  const aliases = buildProviderAliases(openRouter);
  return Object.fromEntries(Object.entries(aliases).map(([provider, models]) => [
    provider,
    { ...(automaticPricing[provider] || {}), ...models },
  ]).concat(Object.entries(automaticPricing).filter(([provider]) => !aliases[provider])));
}

export function invalidate() {
  autoCache=null;
  cache = { value: null, expiresAt: 0 };
}

async function getUserPricing() {
  return await pricingKv.getAll();
}

export async function getPricing() {
  const now = Date.now();
  if (cache.value && cache.expiresAt > now) return cache.value;

  const userPricing = await getUserPricing();
  const automaticPricing = await automaticRates();
  const { PROVIDER_PRICING } = await import("open-sse/providers/pricing.js");
  const merged = {};

  for (const [provider, models] of Object.entries(PROVIDER_PRICING)) {
    merged[provider] = { ...models, ...(automaticPricing[provider] || {}) };
    if (userPricing[provider]) {
      for (const [model, pricing] of Object.entries(userPricing[provider])) {
        merged[provider][model] = merged[provider][model]
          ? { ...merged[provider][model], ...pricing }
          : pricing;
      }
    }
  }

  for (const [provider, models] of Object.entries(userPricing)) {
    if (!merged[provider]) {
      merged[provider] = { ...(automaticPricing[provider] || {}), ...models };
    } else {
      for (const [model, pricing] of Object.entries(models)) {
        if (!merged[provider][model]) merged[provider][model] = pricing;
      }
    }
  }

  // Include automatically synced providers that are not part of the built-in catalog.
  for (const [provider, models] of Object.entries(automaticPricing)) {
    if (provider === "_meta") continue;
    if (!merged[provider]) merged[provider] = { ...models };
  }

  cache = { value: merged, expiresAt: now + CACHE_TTL_MS };
  return merged;
}

export async function getPricingForModel(provider, model, tier) {
  if (!model) return null;
  const userPricing = await getUserPricing();
  const {getCatalogPricing}=await import('open-sse/providers/catalogOverride.js');
  const automatic=await automaticRates();
  return resolveUsagePrice({provider,model,tier,manual:userPricing[provider],
    automatic:automatic[provider],catalog:getCatalogPricing});
}

// One synchronous snapshot for all model/tier lookups in a usage report.
export function usageRateSnapshot(db, catalog) {
  const read = scope => Object.fromEntries(db.all('SELECT key, value FROM kv WHERE scope = ?', [scope])
    .map(row => [row.key, parseJson(row.value, {})]));
  const manual = read('pricing');
  const automatic = withOpenRouterAliases(dropNegativeRates(read('pricingAuto')));
  return (provider, model, tier) => resolveUsagePrice({provider, model, tier, catalog,
    manual: manual[provider], automatic: automatic[provider]});
}

// Atomic merge inside transaction (per-provider read-modify-write)
export async function updatePricing(pricingData) {
  const db = await getAdapter();
  db.transaction(() => {
    for (const [provider, models] of Object.entries(pricingData)) {
      const row = db.get(`SELECT value FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
      const current = row ? (parseJson(row.value, {}) || {}) : {};
      const merged = { ...current };
      for (const [model, pricing] of Object.entries(models)) {
        merged[model] = pricing;
      }
      db.run(
        `INSERT INTO kv(scope, key, value) VALUES('pricing', ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
        [provider, stringifyJson(merged)]
      );
    }
  });
  invalidate();
  return await getUserPricing();
}

export async function resetPricing(provider, model) {
  if (!provider) return await getUserPricing();
  const db = await getAdapter();
  db.transaction(() => {
    if (!model) {
      db.run(`DELETE FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
      return;
    }
    const row = db.get(`SELECT value FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
    const current = row ? (parseJson(row.value, {}) || {}) : {};
    delete current[model];
    if (Object.keys(current).length === 0) {
      db.run(`DELETE FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
    } else {
      db.run(
        `INSERT INTO kv(scope, key, value) VALUES('pricing', ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
        [provider, stringifyJson(current)]
      );
    }
  });
  invalidate();
  return await getUserPricing();
}

export async function resetAllPricing() {
  await pricingKv.clear();
  invalidate();
  return {};
}
