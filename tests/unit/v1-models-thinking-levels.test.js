import { describe, expect, it, vi } from "vitest";
import { getThinkingLevels } from "../../open-sse/providers/thinkingLevels.js";

const db = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getCombos: vi.fn(async () => []),
  getCustomModels: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
}));

vi.mock("@/lib/localDb", () => db);
vi.mock("@/lib/disabledModelsDb", () => ({
  getDisabledModels: vi.fn(async () => ({})),
}));

const { buildModelsList } = await import("../../src/app/api/v1/models/route.js");

it('shares only successful public OpenCode discovery, rechecking local settings and expiry', async () => {
  vi.useFakeTimers();
  const fetchModels = vi.fn().mockResolvedValueOnce(new Response(null, {status:503}))
    .mockImplementation(async () => Response.json({data:[{id:'fixture-free'}]}));
  vi.stubGlobal('fetch', fetchModels);
  const conn = { id: 1, provider: 'opencode', isActive: true };
  db.getProviderConnections.mockResolvedValue([conn]);
  try {
    const list = async () => (await buildModelsList(['llm'])).map(m => m.id);
    expect(await list()).not.toContain('oc/fixture-free');
    const results = await Promise.all([list(),list()]);
    for (const ids of results) expect(ids).toContain('oc/fixture-free');
    expect(await list()).toContain('oc/fixture-free');
    expect(fetchModels).toHaveBeenCalledTimes(2);
    db.getProviderConnections.mockResolvedValue([{...conn,providerSpecificData:{enabledModels:['big-pickle']}}]);
    expect(await list()).not.toContain('oc/fixture-free');
    db.getProviderConnections.mockResolvedValue([conn]);
    vi.advanceTimersByTime(61000);
    let finish;
    fetchModels.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const stale = await Promise.all([list(),list()]);
    expect(stale[0]).toContain('oc/fixture-free');
    expect(fetchModels).toHaveBeenCalledTimes(3);
    finish(new Response(null,{status:503}));
    await vi.advanceTimersByTimeAsync(300000);
    fetchModels.mockResolvedValueOnce(Response.json({data:[{id:'new-free'}]}));
    expect(await list()).toContain('oc/new-free');
    expect(fetchModels).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
});

async function listFor(providerId, modelId) {
  db.getProviderConnections.mockResolvedValue([{
    id: 1,
    provider: providerId,
    isActive: true,
    providerSpecificData: { enabledModels: [modelId] },
  }]);
  const models = await buildModelsList(["llm"]);
  return models.find((m) => m.id.endsWith(`/${modelId}`));
}

describe("/v1/models thinking_levels", () => {
  it("publishes the same levels the dashboard picker uses", async () => {
    const entry = await listFor("claude", "claude-haiku-5-5");
    expect(entry).toBeDefined();
    expect(entry.thinking_levels).toEqual(getThinkingLevels("claude", "claude-haiku-5-5"));
    expect(entry.thinking_levels.length).toBeGreaterThan(0);
  });

  it("omits the field for models without reasoning", async () => {
    const entry = await listFor("claude", "claude-haiku-4-5-20251001");
    if (entry && getThinkingLevels("claude", "claude-haiku-4-5-20251001") === null) {
      expect(entry).not.toHaveProperty("thinking_levels");
    }
  });
});
