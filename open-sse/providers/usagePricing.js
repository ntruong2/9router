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

// Only peel known modifiers. A version, vendor namespace or product like -mini
// is part of the model identity. Fast is priced separately, exactly once.
function pricingCandidates(model, fast) {
  let name = fast ? model.slice(0, model.lastIndexOf('(fast')) : model;
  const candidates = [name];
  for (const suffix of [/\((?:none|minimal|low|medium|high|xhigh|max)\)$/, /\[1m\]$/, /-(?:sunburst|flare)$/]) {
    const shorter = name.replace(suffix, '');
    if (!shorter || shorter.endsWith('/')) break;
    if (shorter !== name) candidates.push(shorter);
    name = shorter;
  }
  return candidates;
}

// Both the live writer and the offline repair use the same provider-scoped resolver.
export function resolveUsagePrice({provider,model,tier,manual={},automatic={},catalog=()=>null}) {
  if(!model) return null;
  const base=normalizedPricingModel(model);
  const billedModel=usageModel(model,tier);
  const fast=billedModel.slice(base.length).includes('(fast');
  const candidates=pricingCandidates(billedModel,fast);
  const root=candidates.at(-1);
  const astra=(root==='gpt-6.3-astra' && ['codex','chatgpt','openai'].includes(provider)) ||
    (provider==='openrouter' && root==='openai/gpt-6.3-astra');
  const standard=astra ? openAIUsageRate('openai','gpt-6.3-astra') : null;
  let rate=null, custom=false;
  for (const id of candidates) {
    if (valid(manual[id])) {
      rate=manual[id];
      custom=true;
      break;
    }
    if (isFreeModel(id) || id.endsWith(':free') || (provider==='opencode' && root==='mimo-v2.6-flash-free')) return ZERO_PRICING;
    if (valid(automatic[id])) rate=automatic[id];
    else if (!id.includes(':')) {
      const list=catalog(provider,id);
      if (valid(list)) rate=list;
    }
    rate ??= openAIUsageRate(provider,id) ?? builtin(provider,id,{patterns:false});
    if (rate) break;
  }
  // Broad built-in globs must never outrank a configured base rate.
  rate ??= builtin(provider,root);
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
