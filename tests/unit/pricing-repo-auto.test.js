// Automatically synced (OpenRouter) pricing is external data: negative sentinel rates must never
// surface as model prices, even when they were stored before the sync started filtering them.
import { beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => ({
  pricing: {},
  pricingAuto: {
    openrouter: { "openai/gpt-6.2-sol": { input: 2, output: 10, cached: 0.1 } },
    typesafe: { "jev-router": { input: -1000000, output: -1000000, cached: -1000000 } },
    _meta: { openrouter: { syncedAt: "2026-11-22T00:00:00.000Z", modelCount: 1 } },
  },
}));

vi.mock("../../src/lib/db/driver.js", () => ({ getAdapter: async () => ({}) }));
vi.mock("../../src/lib/db/helpers/kvStore.js", () => ({
  makeKv: (scope) => ({
    getAll: async () => kv[scope] || {},
    get: async (key, fallback = null) => kv[scope]?.[key] ?? fallback,
    set: async () => {},
  }),
}));

const { getPricingForModel, invalidate } = await import("../../src/lib/db/repos/pricingRepo.js");
beforeEach(()=>invalidate());

describe("pricingRepo automatic pricing", () => {
  it('inherits changing OpenRouter rates before built-ins and respects manual base and exact prices',async()=>{
    const id='gpt-6.3-astra';
    const rates={input:9,cached:0.5,output:45,long_context:{threshold:272000,input:18,cached:1,output:70}};
    kv.pricingAuto.openrouter['openai/'+id]=rates;
    try {
      expect(await getPricingForModel('codex',id+'[1m](fast-low)','priority')).toMatchObject({input:18,output:90,cached:1,long_context:{input:36,output:140}});
      expect(await getPricingForModel('chatgpt',id+'(high)')).toMatchObject({input:9});
      kv.pricing.codex={[id]:{input:3,output:4},[id+'(fast)']:{input:0,output:0}};
      expect(await getPricingForModel('codex',id+'(low)')).toMatchObject({input:3});
      expect(await getPricingForModel('codex',id+'(fast)')).toMatchObject({input:6});
    } finally {delete kv.pricing.codex;delete kv.pricingAuto.openrouter['openai/'+id];}
  });
  it('prices Astra variants from the base and applies Fast once',async()=>{
    const id='gpt-6.3-astra';
    kv.pricingAuto.openrouter['openai/'+id]={input:8,output:40,cached:0.4};
    const {calculateCostFromTokens:cost}=await import('open-sse/providers/pricing.js');
    for(const suffix of ['(fast-low)','[1m](fast)','(fast)(high)']){
      const rate=await getPricingForModel('codex',id+suffix);
      expect(rate).toMatchObject({input:16,output:80,cached:0.8});
      expect(cost({prompt_tokens:272001,cached_tokens:272000,completion_tokens:100,reasoning_tokens:50},rate)).toBeCloseTo((32+272000*1.6+12000)/1e6,9);
    }
    expect(await getPricingForModel('codex',id+'(low)')).toMatchObject({input:8});
    expect(await getPricingForModel('codex',id+'(fake)')).toBeFalsy();
    kv.pricing.codex={[id+'(fast)']:{input:1,output:2,cached:0}};
    expect(cost({prompt_tokens:100,cached_tokens:100},await getPricingForModel('codex',id+'(fast)'))).toBeCloseTo(0.00008,9);
    delete kv.pricing.codex;
  });
  it('requires the actual image/text split for mixed image rates',async()=>{
    const {costParts}=await import('open-sse/providers/pricing.js');
    const rate=await getPricingForModel('codex','gpt-image-2.6-sunburst');
    expect(costParts({prompt_tokens:100,completion_tokens:20},rate)).toBeNull();
    expect(costParts({prompt_tokens:100,image_input_tokens:40,completion_tokens:20},rate)).toMatchObject({inputCost:0.00062,outputCost:0.0006});
  });
  it("ignores stored negative rates from the OpenRouter sentinel", async () => {
    expect(await getPricingForModel("typesafe", "jev-router")).toBeFalsy();
  });

  it("still serves valid synced rates", async () => {
    expect(await getPricingForModel("codex", "gpt-6.2-sol")).toMatchObject({ input: 2, output: 10 });
  });
});
