import { makeKv } from "@/lib/db/helpers/kvStore.js";
import { invalidate as invalidatePricing } from '@/lib/db/repos/pricingRepo.js';
import { buildProviderAliases } from '../../../open-sse/providers/usagePricing.js';
export { buildProviderAliases };
export { RESERVED_ALIAS_NAMESPACES } from '../../../open-sse/providers/usagePricing.js';

const autoPricingKv = makeKv("pricingAuto");
const AUTO_PRICING_META_KEY = "_meta";
export const OPENAI_PRICING_URL = "https://openai.com/api/pricing/";
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

function numberFrom(value) {
  const number = Number.parseFloat(String(value || "").replace(/,/g, ""));
  return Number.isFinite(number) ? number : null;
}

function roundRate(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function parseOpenAiPricingHtml(html, modelNames = ["gpt-6.2-sol", "gpt-6.2-astra"]) {
  const result = {};
  for (const model of modelNames) {
    const modelLabel = model.split(/[-_. ]+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[-_. ]+");
    const block = String(html).match(new RegExp(`.{0,500}${modelLabel}.{0,1400}`, "is"))?.[0] || "";
    const input = block.match(/Input:\\n?\s*\$([\d.]+)/i)?.[1];
    const cached = block.match(/Cached input:\\n?\s*\$([\d.]+)/i)?.[1];
    const output = block.match(/Output:\\n?\s*\$([\d.]+)/i)?.[1];
    const values = { input: numberFrom(input), cached: numberFrom(cached), output: numberFrom(output) };
    if (Object.values(values).every((value) => value !== null)) {
      result[model] = { ...values, reasoning: values.output, cache_creation: values.input, source: "openai", syncedAt: new Date().toISOString() };
    }
  }
  return result;
}

export async function syncOpenAiPricing(fetchImpl = fetch) {
  const response = await fetchImpl(OPENAI_PRICING_URL, { headers: { Accept: "text/html" } });
  if (!response.ok) throw new Error(`OpenAI pricing returned HTTP ${response.status}`);
  const parsed = parseOpenAiPricingHtml(await response.text());
  if (!Object.keys(parsed).length) throw new Error("OpenAI pricing page had no recognized prices");
  await autoPricingKv.set("openai", parsed);
  await autoPricingKv.set("codex", parsed);
  await updateAutomaticPricingMeta("openai", Object.keys(parsed).length);
  await updateAutomaticPricingMeta("codex", Object.keys(parsed).length);
  invalidatePricing();
  return parsed;
}

function tokenRates(p) {
  const raw={input:p.prompt,output:p.completion,cached:p.input_cache_read ?? p.cache_read ?? p.prompt,
    cache_creation:p.input_cache_write ?? p.prompt};
  if (p.input_cache_write_1h!=null) raw.cache_creation_1h=p.input_cache_write_1h;
  const rates={};
  for(const [key,value] of Object.entries(raw)) {
    if(!['number','string'].includes(typeof value) || !String(value).trim()) return null;
    const rate=Number(value)*1e6;
    if(!Number.isFinite(rate) || rate<0) return null;
    rates[key]=roundRate(rate);
  }
  return {...rates,reasoning:rates.output};
}

export function parseOpenRouterModels(body) {
  const models = Array.isArray(body?.data) ? body.data : [];
  const syncedAt = new Date().toISOString();
  return Object.fromEntries(models.flatMap((model) => {
    const pricing = model?.pricing || {};
    const rates=tokenRates(pricing);
    if (!model.id || !rates) return [];
    const tiers=[], schedules=[];
    for(const offer of Array.isArray(pricing.overrides)?pricing.overrides:[]) {
      if(!offer) continue;
      const values=tokenRates({...pricing,...offer});
      if(!values) continue;
      const threshold=Number(offer.min_prompt_tokens);
      if(offer.utc_start!=null || offer.utc_days) {
        schedules.push({...values,start:offer.utc_start,end:offer.utc_end,days:offer.utc_days,threshold:threshold||0});
      } else if(Number.isSafeInteger(threshold) && threshold>0) tiers.push({...values,threshold});
    }
    tiers.sort((a,b)=>a.threshold-b.threshold);
    if(tiers.length) rates.long_context=tiers[0];
    if(tiers.length>1) rates.context_tiers=tiers;
    if(schedules.length) rates.schedules=schedules;
    return [[model.id, {...rates,source:'openrouter',syncedAt}]];
  }));
}

export function buildOpenAiAliases(openRouterPricing) {
  const aliases = {};
  for (const [modelId, pricing] of Object.entries(openRouterPricing)) {
    if (!modelId.startsWith("openai/")) continue;
    const model = modelId.slice("openai/".length);
    if (!model || model.includes(":")) continue;
    aliases[model] = { ...pricing, source: "openrouter-alias" };
  }
  return aliases;
}


export async function syncOpenRouterPricing(fetchImpl = fetch) {
  const response = await fetchImpl(OPENROUTER_MODELS_URL, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`OpenRouter models returned HTTP ${response.status}`);
  const parsed = parseOpenRouterModels(await response.json());
  if (!Object.keys(parsed).length) throw new Error("OpenRouter returned no model prices");
  await autoPricingKv.set("openrouter", parsed);
  const providerAliases = buildProviderAliases(parsed);
  for (const [provider, aliases] of Object.entries(providerAliases)) {
    await autoPricingKv.set(provider, aliases);
    await updateAutomaticPricingMeta(provider, Object.keys(aliases).length);
  }
  await updateAutomaticPricingMeta("openrouter", Object.keys(parsed).length);
  invalidatePricing();
  return parsed;
}

async function updateAutomaticPricingMeta(provider, modelCount) {
  const current = await autoPricingKv.get(AUTO_PRICING_META_KEY, {});
  await autoPricingKv.set(AUTO_PRICING_META_KEY, {
    ...current,
    [provider]: {
      syncedAt: new Date().toISOString(),
      modelCount,
    },
  });
}

export async function getAutomaticPricingMeta() {
  return autoPricingKv.get(AUTO_PRICING_META_KEY, {});
}
