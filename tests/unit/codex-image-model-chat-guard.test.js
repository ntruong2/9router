// A Codex image model sent to the chat/responses endpoint must be rejected locally:
// upstream answers 400 "model is not supported when using Codex" on every account,
// and the codex error rule would lock that model on all of them for 30 minutes,
// blocking legitimate /v1/images traffic.
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: true })),
  handleChatCore: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ requireApiKey: false, comboStrategy: "fallback" }),
  getModelAliases: async () => ({}),
  getComboByName: async () => null,
  getProviderNodes: async () => [],
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
  getCustomModels: async () => [],
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async () => null }));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: vi.fn() }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: mocks.markAccountUnavailable,
  clearAccountError: vi.fn(),
  extractApiKey: () => null,
  isValidApiKey: async () => true,
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_p, c) => c,
  updateProviderCredentials: vi.fn(),
}));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: mocks.handleChatCore }));

const { handleChat } = await import("../../src/sse/handlers/chat.js");
const { isChatRejectedImageModel } = await import("../../open-sse/config/providerModels.js");

const post = (path, body) => new Request(`http://localhost${path}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getProviderCredentials.mockResolvedValue({ connectionId: "conn", connectionName: "mock" });
  mocks.handleChatCore.mockResolvedValue({
    success: true,
    response: new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
  });
});

describe("isChatRejectedImageModel", () => {
  it("flags codex image models only", () => {
    expect(isChatRejectedImageModel("codex", "gpt-image-2.6-sunburst")).toBe(true);
    expect(isChatRejectedImageModel("codex", "gpt-image-2.6")).toBe(true);
    expect(isChatRejectedImageModel("codex", "gpt-6.2-sol")).toBe(false);
    expect(isChatRejectedImageModel("openai", "gpt-image-2.5-sunburst")).toBe(false);
    expect(isChatRejectedImageModel("antigravity", "gemini-3-pro-image")).toBe(false);
  });
});

describe("chat endpoint with a codex image model", () => {
  for (const path of ["/v1/chat/completions", "/v1/responses"]) {
    it(`${path}: returns 400 without picking or locking any account`, async () => {
      const body = path === "/v1/responses"
        ? { model: "cx/gpt-image-2.6-sunburst", input: "hi", stream: true }
        : { model: "cx/gpt-image-2.6-sunburst", messages: [{ role: "user", content: "hi" }], stream: true };
      const res = await handleChat(post(path, body));
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toMatch(/image model.*\/v1\/images/);
      expect(mocks.getProviderCredentials).not.toHaveBeenCalled();
      expect(mocks.handleChatCore).not.toHaveBeenCalled();
      expect(mocks.markAccountUnavailable).not.toHaveBeenCalled();
    });
  }

  it("codex chat models still go through", async () => {
    const res = await handleChat(post("/v1/chat/completions", {
      model: "cx/gpt-6.2-sol", messages: [{ role: "user", content: "hi" }], stream: true,
    }));
    expect(res.status).toBe(200);
    expect(mocks.handleChatCore).toHaveBeenCalledTimes(1);
  });
});
