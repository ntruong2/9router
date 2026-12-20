import { describe, expect, it, vi } from "vitest";
import { getProviderCredentials, markAccountUnavailable } from "@/sse/services/auth.js";
import { handleChat, scopeSessionId } from "@/sse/handlers/chat.js";
import { handleChatCore } from "open-sse/handlers/chatCore.js";

vi.mock("@/sse/services/auth.js", () => ({
  clearProviderSessionPin: vi.fn(),
  getProviderCredentials: vi.fn(),
  extractApiKey: () => null,
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: false })),
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({ checkAndRefreshToken: async (_provider, credentials) => credentials }));
vi.mock("open-sse/handlers/chatCore.js", () => ({ handleChatCore: vi.fn() }));
import { getSettings } from "@/lib/localDb";
import { releaseAfterEventStream } from "@/shared/services/sessionLoad.js";
import { POST as compact } from "@/app/api/v1/responses/compact/route.js";
vi.mock("@/lib/localDb", () => ({ getSettings: vi.fn(async () => ({})) }));

it("reuses chat settings across retries but reloads them on the next request", async () => {
  const { readLiveSpeed } = await import('@/shared/services/liveSpeed.js');
  getSettings.mockClear();
  for (const customPrompt of ['first', 'second']) {
    getSettings.mockResolvedValue({ customPromptEnabled: true, customPrompt });
    getProviderCredentials.mockResolvedValueOnce({ connectionId: 'a' }).mockResolvedValueOnce({ connectionId: 'b' });
    markAccountUnavailable.mockResolvedValueOnce({ shouldFallback: true });
    handleChatCore.mockResolvedValueOnce({ success: false, status: 503, response: new Response() })
      .mockResolvedValueOnce({ success: true, response: new Response('ok') });
    await handleChat(new Request('http://localhost/v1/chat/completions', { method: 'POST', body: JSON.stringify({model:'codex/test',messages:[]}) }));
    expect(handleChatCore).toHaveBeenLastCalledWith(expect.objectContaining({ customPrompt }));
  }
  expect(getSettings).toHaveBeenCalledTimes(2);
  expect(readLiveSpeed()).toMatchObject({attempts:4,errorRate:0.5,fallbackRate:0.5});
});

it('releases capacity immediately on abort even if upstream cancel is pending', async () => {
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const release = vi.fn();
  const controller = new AbortController();
  const response = new Response(new ReadableStream({ cancel: () => gate }), {headers:{'content-type':'text/event-stream'}});
  const wrapped = releaseAfterEventStream(response, release, controller.signal);
  const read = wrapped.body.getReader().read();
  await Promise.resolve();
  controller.abort();
  try { expect(release).toHaveBeenCalledWith({error:false,cancelled:true}); } finally { finish(); await read; }
  expect(release).toHaveBeenCalledTimes(1);
});

it('distinguishes consumer cancellation without a request abort from upstream failure',async()=>{
  const release=vi.fn();
  const response=new Response(new ReadableStream(),{headers:{'content-type':'text/event-stream'}});
  await releaseAfterEventStream(response,release).body.cancel();
  expect(release).toHaveBeenCalledWith({error:false,cancelled:true});
});

it('does not start another attempt or cool down an account after client disconnect', async () => {
  const controller = new AbortController();
  const releaseChatSlot = vi.fn();
  getProviderCredentials.mockResolvedValueOnce({ connectionId:'a', releaseChatSlot });
  markAccountUnavailable.mockClear();
  handleChatCore.mockImplementationOnce(async () => {
    controller.abort();
    return {success:false, status:503, response:new Response(null,{status:503})};
  });
  const response = await handleChat(new Request('http://localhost/v1/chat/completions', { signal:controller.signal, method:'POST',body:JSON.stringify({model:'codex/test',messages:[]}) }));
  expect(response.status).toBe(499);
  expect(releaseChatSlot).toHaveBeenCalledTimes(1);
  expect(markAccountUnavailable).not.toHaveBeenCalled();
});
vi.mock("@/sse/services/model.js", () => ({
  getComboModels: async () => null,
  getModelInfo: async () => ({ provider: "codex", model: "test" }),
}));
vi.mock("@/sse/services/keyAccess.js", async original => ({
  ...await original(),
  getKeyAccessContext: async () => null,
  enforceKeyAccess: async () => null,
  filterAdapterModels: async (_access, models) => models,
}));

describe("session pin tenant scope", () => {
  it('keeps native Gemini conversation identity across conversion and isolates Google API keys',async()=>{
    const {POST}=await import('@/app/api/v1beta/models/[...path]/route.js');
    const ids=[];
    for(const key of ['a','b','c']) {
      getProviderCredentials.mockResolvedValueOnce({connectionId:'a'});
      handleChatCore.mockResolvedValueOnce({success:true,response:Response.json({choices:[{message:{content:'ok'}}]})});
      await POST(new Request(`http://localhost/v1beta/models/test:generateContent${key==='c'?'?key=c':''}`,{
        method:'POST',headers:key==='c'?{}:{'x-goog-api-key':key},body:JSON.stringify({conversation_id:'demo',contents:[{role:'user',parts:[{text:'test'}]}]})
      }),{params:{path:['test:generateContent']}});
      const options=getProviderCredentials.mock.calls.at(-1)[3];
      expect(options.stableSession).toBe(true);
      expect(options.sessionId).toMatch(/^api:/);
      ids.push(options.sessionId);
    }
    expect(new Set(ids).size).toBe(3);
  });
  it('isolates client namespaces and never pins a request ID, shared cache key or inferred history',async()=>{
    const route=async(headers,body={})=>{
      getProviderCredentials.mockResolvedValueOnce({connectionId:'a'});
      handleChatCore.mockResolvedValueOnce({success:true,response:new Response('ok')});
      await handleChat(new Request('http://localhost/v1/chat/completions',{method:'POST',headers,
        body:JSON.stringify({model:'codex/test',messages:[{role:'assistant',content:'a'.repeat(80)}],...body})}));
      return getProviderCredentials.mock.calls.at(-1)[3];
    };
    const ids=new Set();
    for (const app of ['Cursor','Cline','Roo Code','Continue','Codex CLI']) {
      const headers={'user-agent':app+'/1.0','x-conversation-id':'same'};
      const options=await route(headers);
      expect(options).toMatchObject({clientApp:app,stableSession:true,openCodeSession:false});
      expect((await route({...headers,'user-agent':app+'/2.0'})).sessionId).toBe(options.sessionId);
      ids.add(options.sessionId);
    }
    expect(ids.size).toBe(5);
    expect(await route({'x-claude-code-session-id':'same'})).toMatchObject({clientApp:'Claude Code',stableSession:true});
    expect(await route({'x-request-id':'same'},{prompt_cache_key:'shared'})).toMatchObject({sessionId:null,stableSession:false});
    expect(await route({'x-opencode-session':'same'},{metadata:{user_id:'x_session_abcd'}})).toMatchObject({sessionId:'same',clientApp:'OpenCode'});
    const custom=await route({'x-session-id':'same','x-9router-app':'app-a'});
    expect(custom.sessionId).not.toBe((await route({'x-session-id':'same','x-9router-app':'app-b'})).sessionId);
  });
  it("isolates the same client session across API keys", () => {
    const first = scopeSessionId("conversation-1", "key-a");
    const second = scopeSessionId("conversation-1", "key-b");
    expect(first).not.toBe(second);
    expect(first).toContain(":conversation-1");
  });

  it("keeps local sessions stable without an API key", () => {
    expect(scopeSessionId("conversation-1", null)).toBe("conversation-1");
  });
});

it('keeps the original cancellation signal and compact flag through the Responses route', async () => {
  getProviderCredentials.mockResolvedValueOnce({ connectionId: 'a' });
  handleChatCore.mockResolvedValueOnce({ success: true, response: new Response('ok') });
  const request = new Request('http://localhost/v1/responses/compact', {
    method: 'POST', body: JSON.stringify({ model: 'codex/test', input: 'history' }),
  });
  await compact(request);
  const attempt = handleChatCore.mock.calls.at(-1)[0];
  expect(attempt.body).toMatchObject({ _compact: true, input: 'history' });
  expect(attempt.clientSignal).toBe(request.signal);
});

it('keeps OpenCode identity across compact, reconnect and agent changes',async()=>{
  for (const agent of ['compact','build','plan']) {
    getProviderCredentials.mockResolvedValueOnce({connectionId:'a'});
    handleChatCore.mockResolvedValueOnce({success:true,response:new Response('ok')});
    const isCompact=agent==='compact';
    const request=new Request('http://localhost/v1/'+(isCompact?'responses/compact':'chat/completions'),{
      method:'POST', headers:{'x-opencode-session':'ses_fixed','x-client-request-id':agent},
      body:JSON.stringify({model:'codex/test',...(isCompact?{input:'old'}:{messages:[{role:'system',content:agent}]})}),
    });
    await (isCompact?compact(request):handleChat(request));
    expect(getProviderCredentials.mock.calls.at(-1)[3]).toMatchObject({sessionId:'ses_fixed',openCodeSession:true,stableSession:true});
  }
});

it('returns a client error for malformed compact input', async () => {
  const response = await compact(new Request('http://localhost/v1/responses/compact', { method: 'POST', body: '{' }));
  expect(response.status).toBe(400);
});

it('reports routing, preparation and provider time separately on the stream', async () => {
  getProviderCredentials.mockResolvedValueOnce({ connectionId:'a' });
  handleChatCore.mockImplementationOnce(async ({timing}) => {
    if (timing) Object.assign(timing, { prepare: 10, upstream: 150 });
    return { success:true, response:new Response('data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}}) };
  });
  const response = await handleChat(new Request('http://localhost/v1/chat/completions', {
    method:'POST',body:JSON.stringify({model:'codex/test',messages:[],stream:true}),
  }));
  expect(response.headers.get('server-timing')).toMatch(/route;dur=[\d.]+, prepare;dur=10, upstream;dur=150/);
});

it("uses one capacity wait budget across repeated wakeups", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  try {
    const waitForChatSlot = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(true), 1000)))
      .mockImplementationOnce((timeout) => new Promise((resolve) => setTimeout(() => resolve(false), timeout)));
    vi.mocked(getProviderCredentials).mockResolvedValue({ waitForChatSlot });
    const responsePromise = handleChat(new Request("http://localhost/api/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "codex/test", messages: [{ role: "user", content: "Test" }] }),
    }));

    await vi.advanceTimersByTimeAsync(1000);
    const waits = waitForChatSlot.mock.calls.map(([timeout]) => timeout);
    expect(waits[0]).toBe(1500);
    expect(waits[1]).toBeGreaterThan(0);
    expect(waits[1]).toBeLessThanOrEqual(500);
    await vi.advanceTimersByTimeAsync(1500);
    const response = await responsePromise;
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("2");
  } finally {
    vi.useRealTimers();
  }
});

it("passes the upstream Retry-After to the account cooldown", async () => {
  vi.mocked(getProviderCredentials).mockResolvedValue({ connectionId: "account-a" });
  vi.mocked(handleChatCore).mockResolvedValue({
    success: false,
    status: 429,
    error: "Rate limited",
    response: new Response(null, { status: 429, headers: { "Retry-After": "45" } }),
  });
  const response = await handleChat(new Request("http://localhost/api/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "codex/test", messages: [{ role: "user", content: "Test" }] }),
  }));
  expect(response.status).toBe(429);
  expect(markAccountUnavailable).toHaveBeenCalledWith("account-a", 429, "Rate limited", "codex", "test", undefined, "45");
});
