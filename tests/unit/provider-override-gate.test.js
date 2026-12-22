import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ settings: {}, updateSettings: vi.fn() }));
vi.mock("@/lib/localDb", async (original) => ({
  ...(await original()),
  getSettings: async () => mocks.settings,
  updateSettings: mocks.updateSettings,
}));

const { PUT } = await import("../../src/app/api/providers/[id]/overrides/route.js");
const { PATCH } = await import("../../src/app/api/settings/route.js");

const json = (method, body) => new Request("http://localhost/api", {
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
const put = (headers) => PUT(json("PUT", { headers }), { params: Promise.resolve({ id: "claude" }) });

describe("provider header override gate", () => {
  beforeEach(() => {
    mocks.settings = {};
    mocks.updateSettings.mockReset();
    mocks.updateSettings.mockImplementation(async (patch) => ({ ...mocks.settings, ...patch }));
  });

  it.each(["x-api-key", "X-API-Key", "api-key", "X-Goog-Api-Key", "Authorization", "Cookie"])("rejects credential header %s", async (name) => {
    const res = await put({ [name]: "fixture-value" });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("fixture-value");
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("still saves ordinary headers", async () => {
    expect((await put({ "User-Agent": "custom" })).status).toBe(200);
    expect(mocks.updateSettings).toHaveBeenCalledWith({ providerOverrides: { claude: { headers: { "User-Agent": "custom" } } } });
  });

  it("cannot be bypassed through the general settings API", async () => {
    const res = await PATCH(json("PATCH", { rtkEnabled: false, providerOverrides: { claude: { headers: { Authorization: "fixture" } } } }));
    expect(res.status).toBe(200);
    expect(mocks.updateSettings).toHaveBeenCalledOnce();
    expect(mocks.updateSettings.mock.calls[0][0]).toHaveProperty("rtkEnabled", false);
    expect(mocks.updateSettings.mock.calls[0][0]).not.toHaveProperty("providerOverrides");
  });
});
