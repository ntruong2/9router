import {getPricingForModel as builtin, isFreeModel, openAIUsageRate, ZERO_PRICING} from './pricing.js';

const namespaces={openai:['openai','codex','chatgpt'],anthropic:['anthropic','claude'],google:['google','gemini']};
export const RESERVED_ALIAS_NAMESPACES=new Set(['openrouter','_meta']);
export function buildProviderAliases(prices) {
  const aliases=Object.create(null);
  for(const [id,rate] of Object.entries(prices)) {
    const slash=id.indexOf('/');
    const vendor=id.slice(0,slash),model=id.slice(slash+1);
    if(slash<=0 || !model || id.includes(':') || RESERVED_ALIAS_NAMESPACES.has(vendor) || vendor in Object.prototype) continue;
    for(const provider of namespaces[vendor] ?? [vendor]) {
      (aliases[provider]??=Object.create(null))[model]={...rate,source:'openrouter-alias'};
    }
  }
  return aliases;
}

export function normalizedPricingModel(model) {
  return model.replace(/(?:\[1m\])?(?:\(fast(?:-(?:low|medium|high|xhigh|max|none|minimal))?\))?(?:\((?:none|minimal|low|medium|high|xhigh|max)\))?$/, '') || model;
}

function valid(rate) {
  return rate && ['input','output'].every(k=>Number.isFinite(rate[k]) && rate[k]>=0) &&
    ['cached','reasoning','cache_creation','cache_creation_1h'].every(k=>rate[k]==null || (Number.isFinite(rate[k]) && rate[k]>=0));
}

// Only the usage record gets a virtual Fast name. Keep context and effort.
export function usageModel(model,tier) {
  if(!model || (tier!=='priority' && tier!=='fast')) return model;
  if(model.slice(normalizedPricingModel(model).length).includes('(fast')) return model;
  const effort=model.match(/\((none|minimal|low|medium|high|xhigh|max)\)$/);
  return effort ? `${model.slice(0,effort.index)}(fast-${effort[1]})` : `${model}(fast)`;
}

function scale(rate,factor) {
  const result={...rate};
  for(const key of ['input','cached','output','reasoning','cache_creation','cache_creation_1h','imageInput','imageCached']) {
    if(rate[key]!=null) result[key]=rate[key]*factor;
  }
  return result;
}

// Both the live writer and the offline repair use the same provider-scoped resolver.
export function resolveUsagePrice({provider,model,tier,manual={},automatic={},catalog=()=>null}) {
  if(!model) return null;
  const base=normalizedPricingModel(model);
  const astra=(base==='gpt-6.3-astra' && ['codex','chatgpt','openai'].includes(provider)) ||
    (provider==='openrouter' && base==='openai/gpt-6.3-astra');
  const fast=usageModel(model,tier).slice(base.length).includes('(fast');
  const lookup=fast?base:model;
  const custom=manual[lookup] ?? manual[base];
  if(!custom && (isFreeModel(base) || base.endsWith(':free') || (provider==='opencode' && base==='mimo-v2.6-flash-free'))) return ZERO_PRICING;
  const standard=astra ? openAIUsageRate('openai','gpt-6.3-astra') : openAIUsageRate(provider,base);
  let rate=custom ?? [automatic[lookup],automatic[base]].find(valid);
  if(!rate && !model.includes(':')) {
    const list=catalog(provider,base);
    if(valid(list)) rate=list;
  }
  if(!rate && provider==='codex' && base==='gpt-image-2.5') return null;
  rate ??= standard ?? builtin(provider,lookup) ?? builtin(provider,base);
  if(!rate || (!astra && !fast)) return rate;
  const factor=fast?2:1;
  const result=scale(rate,factor);
  if(astra) result.reasoningIncluded=true;
  if(rate.long_context) result.long_context=scale(rate.long_context,factor);
  else if(astra && !custom) result.long_context=scale(standard.long_context,factor);
  for(const field of ['context_tiers','schedules']) {
    if(rate[field]) result[field]=rate[field].map(value=>scale(value,factor));
  }
  return result;
}
