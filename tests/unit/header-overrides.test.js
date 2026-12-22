import { beforeEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "../../open-sse/executors/index.js";
import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: vi.fn() }));

// What the upstream receives: fetch builds a Headers object, which joins case variants with ", ".
async function sentHeaders(provider, overrides) {
  const oauth = provider === "claude";
  await getExecutor(provider).execute({
    model: "claude-opus-5-5",
    body: { model: "claude-opus-5-5", messages: [], max_tokens: 10 },
    stream: true,
    credentials: oauth ? { accessToken: "fixture" } : { apiKey: "fixture" },
    providerOverrides: overrides && { headers: overrides },
  });
  return new Headers(proxyAwareFetch.mock.calls.at(-1)[1].headers);
}

describe("per-provider header overrides", () => {
  beforeEach(() => {
    proxyAwareFetch.mockReset();
    proxyAwareFetch.mockImplementation(async () => Response.json({}));
  });

  it.each(["claude", "anthropic", "glm", "openrouter", "openai"])("%s: an override replaces the built-in value whatever its case", async (provider) => {
    const builtin = await sentHeaders(provider, null);
    const names = [...builtin.keys()].filter((name) => !["content-type", "authorization", "x-api-key"].includes(name));
    expect(names.length).toBeGreaterThan(0);
    for (const spell of [(n) => n, (n) => n.toUpperCase(), (n) => n.replace(/^./, (c) => c.toUpperCase())]) {
      const sent = await sentHeaders(provider, Object.fromEntries(names.map((name) => [spell(name), `override-${name}`])));
      for (const name of names) expect(sent.get(name)).toBe(`override-${name}`);
      expect(sent.get("content-type")).toBe("application/json");
      for (const auth of ["authorization", "x-api-key"]) expect(sent.get(auth)).toBe(builtin.get(auth));
    }
  });

  it("uses the last value when the override repeats a name in different case", async () => {
    const sent = await sentHeaders("claude", { "X-Custom": "first", "x-custom": "second" });
    expect(sent.get("x-custom")).toBe("second");
  });

  it("does not change headers without an override", async () => {
    const builtin = await sentHeaders("claude", null);
    const custom = await sentHeaders("claude", { "X-Custom": "1" });
    for (const name of ["accept", "anthropic-version", "anthropic-beta"]) expect(custom.get(name)).toBe(builtin.get(name));
  });
});
