import { describe, expect, it } from "vitest";
import {costParts} from 'open-sse/providers/pricing.js';
import {resolveUsagePrice,usageModel} from 'open-sse/providers/usagePricing.js';
import {readDiscount} from '@/shared/services/cacheSavings.js';
import { buildOpenAiAliases, buildProviderAliases, parseOpenAiPricingHtml, parseOpenRouterModels } from "@/shared/services/pricingSync.js";

describe("automatic pricing sync", () => {
  it.each(['codex','openrouter','custom'])('resolves the longest recognized variant in %s without crossing families', provider => {
    const base={input:2,output:5}, variant={input:3,output:7}, exact={input:4,output:9};
    const model='vendor/demo-sunburst[1m](high)';
    const manual={'vendor/demo':base};
    const resolve=(name,automatic={})=>resolveUsagePrice({provider,model:name,manual,automatic});
    expect(resolve(model)).toEqual(base);
    expect(resolve(model,{'vendor/demo-sunburst':variant})).toEqual(variant);
    expect(resolve(model,{'vendor/demo-sunburst[1m]':variant,[model]:exact})).toEqual(exact);
    expect(resolve('vendor/demo-flare(fast-low)')).toMatchObject({input:4,output:10});
    for(const name of ['other/demo-flare','vendor/demo-pro','vendor/demo-2.0','vendor/demo(fake)','vendor/demo:paid']) {
      expect(resolve(name)).toBeNull();
    }
    expect(resolve('vendor/demo-flare:free').input).toBe(0);
  });
  it('inherits configured image rates before static defaults and preserves image accounting',()=>{
    const rate={input:6,output:33,imageInput:10,imageCached:3};
    for (const id of ['gpt-image-2.5','gpt-image-2.6']) {
      const args={provider:'codex',model:id+'-sunburst'};
      expect(resolveUsagePrice({...args,automatic:{[id]:rate}})).toEqual(rate);
      expect(resolveUsagePrice({...args,catalog:(_,key)=>key===id?rate:null})).toEqual(rate);
      expect(resolveUsagePrice({...args,model:id})).toMatchObject({input:5,imageInput:8,output:30});
      expect(costParts({prompt_tokens:20,completion_tokens:3},resolveUsagePrice(args))).toBeNull();
    }
  });
  it('maps priority to the Fast usage name once, preserving context and reasoning',()=>{
    expect(usageModel('demo[1m]','priority')).toBe('demo[1m](fast)');
    expect(usageModel('demo[1m](high)','priority')).toBe('demo[1m](fast-high)');
    expect(usageModel('demo(fast-low)','priority')).toBe('demo(fast-low)');
    expect(usageModel('demo','default')).toBe('demo');
  });
  it('doubles Fast exactly once across providers, tiers and base price overrides',()=>{
    const rate={input:2,output:10,cached:.1,cache_creation:3,reasoning:10,long_context:{threshold:100,input:4,output:15}};
    const args={provider:'codex',model:'demo[1m](fast-low)',automatic:{demo:rate}};
    expect(resolveUsagePrice({...args,tier:'priority'})).toMatchObject({input:4,output:20,cached:.2,cache_creation:6,reasoning:20,long_context:{input:8,output:30}});
    expect(resolveUsagePrice({...args,provider:'other',model:'demo',tier:'fast',manual:{demo:rate}}).input).toBe(4);
    expect(resolveUsagePrice({...args,model:'demo',tier:'priority',automatic:{demo:rate,'demo(fast)':{input:7,output:11}}}).input).toBe(4);
    expect(resolveUsagePrice({...args,model:'demo(high)'}).input).toBe(2);
    expect(resolveUsagePrice({...args,model:'demo-fast',automatic:{'demo-fast':rate}}).input).toBe(2);
  });
  it('uses the applicable threshold and request UTC time for both billing and savings',()=>{
    const pricing={prompt:'0.000001',completion:'0.000003',input_cache_read:0};
    const rates=parseOpenRouterModels({data:[{id:'layers',pricing:{...pricing,overrides:[{min_prompt_tokens:200,prompt:'0.000004'},{min_prompt_tokens:100,prompt:'0.000002'}]}},
      {id:'timed',pricing:{...pricing,overrides:[{utc_start:2300,utc_end:100,prompt:'0.000007'}]}}]});
    expect(costParts({prompt_tokens:200},rates.layers).total).toBeCloseTo(.0004,9);
    expect(costParts({prompt_tokens:201},rates.layers).total).toBeCloseTo(.000804,9);
    for(const [time,rate] of [['23:00',7],['00:59',7],['01:00',1]]) {
      const timestamp=`2026-12-20T${time}:00Z`;
      const tokens={prompt_tokens:200,cached_tokens:100};
      expect(costParts(tokens,rates.timed,timestamp).total).toBeCloseTo(rate/10000,9);
      expect(readDiscount(tokens,rates.timed,timestamp)).toBeCloseTo(rate/10000,9);
    }
  });
  it('uses the base price even when a separate Fast price exists',()=>{
    const base='gpt-6.3-astra',model=base+'(fast-low)';
    const catalog=()=>({input:3,output:12});
    const args={provider:'codex',model,catalog};
    expect(resolveUsagePrice(args).input).toBe(6);
    expect(resolveUsagePrice({...args,automatic:{[base+'(fast)']:{input:14,output:70}}}).input).toBe(6);
    expect(resolveUsagePrice({...args,model:'cline-free/abc'}).input).toBe(0);
    expect(resolveUsagePrice({...args,model:'demo:free'}).input).toBe(0);
  });
  it('converts cache writes and context tiers without mistaking timed offers for context rates',()=>{
    const rates=parseOpenRouterModels({data:[{id:'openai/demo',pricing:{prompt:'0.000009',completion:'0.00004',input_cache_read:'0',input_cache_write:'0.000011',input_cache_write_1h:'0.00002',overrides:[
      {utc_start:0,utc_end:100,prompt:'0.000003'},
      {min_prompt_tokens:272000,prompt:'0.000018',completion:'0.00006',input_cache_read:'0.0000008',input_cache_write:'0.000022'},
    ]}},{id:'bad',pricing:{prompt:'oops',completion:'0'}}]});
    expect(rates['openai/demo']).toMatchObject({input:9,cached:0,cache_creation:11,cache_creation_1h:20,long_context:{threshold:272000,input:18,output:60,cached:0.8,cache_creation:22}});
    expect(rates.bad).toBeUndefined();
  });
  it("parses OpenAI pricing cards", () => {
    const html = "GPT-6.2 Sol Input:\\n$2.00 / 1M tokens\\n\\nCached input:\\n$0.10 / 1M tokens\\n\\nOutput:\\n$10.00 / 1M tokens";
    expect(parseOpenAiPricingHtml(html, ["gpt-6.2-sol"])["gpt-6.2-sol"]).toMatchObject({ input: 2, cached: 0.1, output: 10 });
  });

  it("converts OpenRouter per-token prices to per-million rates", () => {
    const pricing = parseOpenRouterModels({ data: [{ id: "openai/gpt-6.2-sol", pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000001" } }] });
    expect(pricing["openai/gpt-6.2-sol"]).toMatchObject({ input: 2, output: 10, cached: 0.1, source: "openrouter" });
  });

  it("creates short OpenAI and Codex aliases for OpenRouter models", () => {
    const aliases = buildOpenAiAliases({
      "openai/gpt-6.2-sol": { input: 2, output: 10 },
      "openai/gpt-6.2-sol:batch": { input: 1, output: 5 },
    });
    expect(aliases["gpt-6.2-sol"]).toMatchObject({ input: 2, output: 10, source: "openrouter-alias" });
    expect(aliases["gpt-6.2-sol:batch"]).toBeUndefined();
  });

  it("maps provider namespaces to internal provider aliases", () => {
    const aliases = buildProviderAliases({
      "anthropic/claude-sonnet-5": { input: 2, output: 10 },
      "google/gemini-3.8-flash": { input: 1, output: 5 },
    });
    expect(aliases.claude["claude-sonnet-5"]).toMatchObject({ input: 2, output: 10 });
    expect(aliases.gemini["gemini-3.8-flash"]).toMatchObject({ input: 1, output: 5 });
  });

  it("skips OpenRouter's -1 dynamic-price sentinel", () => {
    const pricing = parseOpenRouterModels({ data: [
      { id: "openrouter/auto", pricing: { prompt: "-1", completion: "-1" } },
      { id: "openai/gpt-6.2-sol", pricing: { prompt: "0.000002", completion: "0.00001" } },
    ] });
    expect(pricing["openrouter/auto"]).toBeUndefined();
    expect(pricing["openai/gpt-6.2-sol"]).toMatchObject({ input: 2, output: 10 });
  });

  it("never builds alias tables for KV keys the sync owns (openrouter, _meta)", () => {
    const aliases = buildProviderAliases({
      "openrouter/fusion": { input: 1, output: 1 },
      "_meta/x": { input: 1, output: 1 },
      "openai/gpt-6.2-sol": { input: 2, output: 10 },
    });
    expect(aliases.openrouter).toBeUndefined();
    expect(aliases._meta).toBeUndefined();
    expect(aliases.codex["gpt-6.2-sol"]).toMatchObject({ input: 2 });
  });
});
