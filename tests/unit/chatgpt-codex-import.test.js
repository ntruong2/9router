import { afterEach, expect, it, vi } from "vitest";
import http from "node:http";
import { GET, POST } from "@/app/api/oauth/[provider]/[action]/route.js";
import chatgpt from "@/lib/oauth/providers/chatgpt.js";
import { clearChatGptSession, getChatGptSessionStatus, stopChatGptProxy } from "@/lib/oauth/utils/server.js";
import { exchangeTokens } from "@/lib/oauth/providers";
import { createProviderConnection, getProviderConnectionById } from "@/models";
vi.mock("@/lib/db/driver.js", () => ({ getAdapter: async () => ({ run() {}, get: () => ({value: 'urn:uuid:host'}) }) }));

vi.mock("@/models", () => ({ createProviderConnection: vi.fn(async row => ({ ...row, id: "new" })),
  updateProviderConnection: vi.fn(), getProviderConnectionById: vi.fn() }));
vi.mock("@/lib/localDb", () => ({ getProviderConnections: async ({ provider }) => [
  { id: "cx1", provider: "codex", email: "one@example.org", accessToken: "private" },
  { id: "cx2", provider: "codex", email: "linked@example.org" },
  { id: "plan", provider: "chatgpt", email: "LINKED@example.org", providerSpecificData: {clientId:'oaiapp_other'} },
].filter(row => row.provider === provider) }));
vi.mock("@/lib/oauth/providers", () => ({ exchangeTokens: vi.fn(), generateAuthData: async (_, uri, meta) => ({
  authUrl: `https://auth.openai.com/oauth/authorize?state=test&client_id=${meta?.clientId || 'dynamic_agent_client'}`, state: "test", nonce: "n", codeVerifier: "v",
}) }));

const context = action => ({ params: Promise.resolve({ provider: "chatgpt", action }) });
const get = (action, id) => GET(new Request(`http://localhost/api/oauth/chatgpt/${action}?state=test&nonce=n&code_verifier=v&redirect_uri=http://127.0.0.1:1456/auth/callback${id ? `&codexConnectionId=${id}` : ""}`), context(action));
afterEach(() => {
  stopChatGptProxy();
  clearChatGptSession("test");
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("only attaches an identity hint to an issued client on the same host", async () => {
  for (const clientId of [undefined, "oaiapp_saved"]) {
    const meta = {clientId, hostId:"urn:uuid:test", idTokenHint:"fake"};
    const config = await chatgpt.prepareConfig(chatgpt.config, meta);
    const params = new URL(chatgpt.buildAuthUrl(config, "http://localhost", "state", "challenge", meta)).searchParams;
    expect(params.get("ext_agent_host_id")).toBe(meta.hostId);
    expect(params.get("id_token_hint")).toBe(clientId ? "fake" : null);
    expect(params.get("agent_name_hint")).toBe(clientId ? null : "9Router");
  }
});

it("hints the selected email only for imports", async () => {
  const normal = await (await get("authorize")).json();
  expect(normal.authUrl).not.toContain("login_hint");
  expect(normal.authUrl).toContain('dynamic_agent_client');
  const data = await (await get("authorize", "cx1")).json();
  expect(new URL(data.authUrl).searchParams.get("login_hint")).toBe("one@example.org");
  expect(JSON.stringify(data)).not.toContain("private");
});
it.each(["cx2", "plan", "missing"])("rejects linked or invalid source %s", async id => {
  expect((await get("authorize", id)).status).toBe(400);
});

it("rejects a callback pasted after cancelling import", async () => {
  await get("authorize", "cx1");
  await get("stop-proxy");
  exchangeTokens.mockResolvedValue({ email: "one@example.org" });
  const result = await POST({ json: async () => ({ code: "abc", state: "test" }) }, context("exchange"));
  expect(result.status).toBe(400);
  expect(exchangeTokens).not.toHaveBeenCalled();
});

it.each([['oaiapp_wrong','user'], ['oaiapp_saved','wrong']])('binds reconnect to the saved client and subject %s %s', async (clientId,subject) => {
  getProviderConnectionById.mockResolvedValue({id:'plan',provider:'chatgpt',idToken:'saved',providerSpecificData:{clientId:'oaiapp_saved',subject:'user'}});
  const response = await GET(new Request('http://localhost/authorize?reconnectConnectionId=plan'), context('authorize'));
  expect((await response.json()).authUrl).toContain('oaiapp_saved');
  exchangeTokens.mockResolvedValue({providerSpecificData:{subject}});
  const result = await POST({json: async()=>({state:'test',code:'abc',meta:{clientId}})},context('exchange'));
  expect(result.status).toBe(400);
});
it('rejects missing plan permission',async()=>{
  await get('authorize','cx1');
  exchangeTokens.mockResolvedValue({email:'one@example.org',isActive:false});
  const result = await POST({json:async()=>({code:'abc',state:'test',meta:{clientId:'oaiapp_new'}})},context('exchange'));
  expect(result.status).toBe(400);
  expect(createProviderConnection).not.toHaveBeenCalled();
});
for (const mode of ["automatic", "manual"]) {
  it.each([["other@example.org", false], [undefined, false], ["ONE@example.org", true]])(
    `${mode} checks returned identity %s before saving`, async (email, allowed) => {
      let callback;
      vi.spyOn(http, "createServer").mockImplementation(handler => {
        callback = handler;
        return { listen: (_port, _host, ready) => ready(), on() {}, close() {} };
      });
      await get("authorize", "cx1");
      expect(await (await get("start-proxy", "cx1")).json()).toMatchObject({ serverSide: true });
      exchangeTokens.mockResolvedValue({ email, accessToken: "plan-token", isActive: true });
      if (mode === "automatic") {
        await callback({ url: "/auth/callback?code=abc&state=test&client_id=oaiapp_new" }, { writeHead() {}, end() {} });
        expect(getChatGptSessionStatus("test").status).toBe(allowed ? "done" : "error");
      } else {
        const result = await POST({ json: async () => ({ code: "abc", state: "test",meta:{clientId:'oaiapp_new'} }) }, context("exchange"));
        expect(result.ok).toBe(allowed);
      }
      expect(createProviderConnection).toHaveBeenCalledTimes(allowed ? 1 : 0);
      if (allowed) expect(createProviderConnection).toHaveBeenCalledWith(expect.objectContaining({ provider: "chatgpt", accessToken: "plan-token" }));
    });
}
