import { afterEach, expect, it, vi } from "vitest";
import { getProviderConnectionById, updateProviderConnection } from "@/lib/localDb";
import { testSingleConnection } from "@/app/api/providers/[id]/test/testUtils.js";

vi.mock("@/lib/localDb", () => ({ getProviderConnectionById: vi.fn(), updateProviderConnection: vi.fn() }));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: async () => ({}) }));

const plan = {
  id: "plan", provider: "chatgpt", authType: "oauth", accessToken: "fake",
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  providerSpecificData: { clientId: "oaiapp_fake", scopes: ["resource.invoke", "chatgpt.tokens.use.direct"] },
};
const expired = { ...plan, expiresAt: "2020-01-01T00:00:00Z", refreshToken: "mock" };
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("clears the unsupported error for an unexpired ChatGPT plan without inference", async () => {
  vi.stubGlobal("fetch", vi.fn());
  getProviderConnectionById.mockResolvedValue(plan);
  expect(await testSingleConnection("plan")).toMatchObject({ valid: true, error: null });
  expect(updateProviderConnection).toHaveBeenCalledWith("plan", expect.objectContaining({ testStatus: "active", lastError: null }));
  expect(fetch).not.toHaveBeenCalled();
});

it("rejects a sign-in without plan permission", async () => {
  getProviderConnectionById.mockResolvedValue({ ...plan, providerSpecificData: { scopes: ["openid"] } });
  expect(await testSingleConnection("plan")).toMatchObject({ valid: false, error: expect.stringMatching(/plan access/i) });
});

it("saves rotated credentials after refresh", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "new", refresh_token: "rotated", expires_in: 3600 })));
  getProviderConnectionById.mockResolvedValue(expired);
  expect(await testSingleConnection("plan")).toMatchObject({ valid: true, refreshed: true });
  expect(updateProviderConnection).toHaveBeenCalledWith("plan", expect.objectContaining({ accessToken: "new", refreshToken: "rotated" }));
});

it("does not count a failed refresh as success", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "invalid_grant" }, { status: 400 })));
  getProviderConnectionById.mockResolvedValue(expired);
  expect(await testSingleConnection("plan")).toMatchObject({ valid: false, refreshed: false, error: expect.stringMatching(/refresh failed/i) });
});
