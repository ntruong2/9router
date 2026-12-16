import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getApiKeys: vi.fn(),
  getCustomModels: vi.fn(),
  getConsistentMachineId: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getApiKeys: mocks.getApiKeys,
  getCustomModels: mocks.getCustomModels,
  getProviderNodes: async () => [],
}));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/shared/utils/machineId", () => ({ getConsistentMachineId: mocks.getConsistentMachineId }));
vi.mock("next/server", () => ({
  NextResponse: {
    json(body, init = {}) {
      return new Response(JSON.stringify(body), { status: init.status || 200, headers: { "Content-Type": "application/json" } });
    },
  },
}));

const originalFetch = global.fetch;

async function postTest(body) {
  const { POST } = await import("../../src/app/api/models/test/route.js");
  const res = await POST(new Request("http://localhost/api/models/test", { method: "POST", body: JSON.stringify(body) }));
  return res.json();
}

describe("model test: video models are not sent to chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getApiKeys.mockResolvedValue([{ key: "sk-internal", isActive: true }]);
    mocks.getCustomModels.mockResolvedValue([]);
    mocks.getConsistentMachineId.mockResolvedValue("cli-token");
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
    }), { status: 200 }));
  });
  afterEach(() => { global.fetch = originalFetch; });

  it("infers video from a custom model and makes no upstream call", async () => {
    mocks.getCustomModels.mockResolvedValue([{ providerAlias: "openrouter", id: "alibaba/wan-3.0", type: "video" }]);
    const data = await postTest({ model: "openrouter/alibaba/wan-3.0" });
    expect(data.ok).toBe(false);
    expect(data.untested).toBe(true);
    expect(data.error).toMatch(/video/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("infers video from a registry model", async () => {
    const data = await postTest({ model: "openrouter/google/veo-3.1" });
    expect(data.untested).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("still pings unknown models as chat", async () => {
    const data = await postTest({ model: "openrouter/some/chat-model" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String(global.fetch.mock.calls[0][0])).toMatch(/\/api\/v1\/chat\/completions$/);
    expect(data.ok).toBe(true);
  });

  it("an explicit kind wins over inference", async () => {
    mocks.getCustomModels.mockResolvedValue([{ providerAlias: "openrouter", id: "x/y", type: "video" }]);
    await postTest({ model: "openrouter/x/y", kind: "llm" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
