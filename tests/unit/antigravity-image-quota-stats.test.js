import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db/index.js", () => ({ countConnectionRequestsSince: vi.fn(async () => 0) }));

const { applyAntigravityImageQuotaOverlay, ANTIGRAVITY_IMAGE_WINDOW_MS } = await import("../../src/lib/usage/antigravityImageQuota.js");
const { parseQuotaData } = await import("../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js");
const { default: antigravity } = await import("../../open-sse/handlers/imageProviders/antigravity.js");
const { default: openrouter } = await import("../../open-sse/handlers/imageProviders/openrouter.js");

const NOW = Date.parse("2026-12-15T05:40:00Z");
const RESET = "2026-12-15T09:23:37Z";

function usage() {
  return {
    quotas: {
      "gemini-nano-banana-3": { used: 2, total: 1000, remainingPercentage: 99.8, resetAt: RESET, displayName: "Nano Banana 3" },
      "gemini-3.1-flash-image": { used: 2, total: 1000, remainingPercentage: 99.8, resetAt: RESET, displayName: "Gemini 3.1 Flash Image" },
      "gemini-3.8-flash-high": { used: 10, total: 1000, remainingPercentage: 99, resetAt: RESET, displayName: "Gemini 3.8 Flash" },
    },
  };
}

describe("Antigravity image quota overlay", () => {
  it("counts this window's images per model and marks a 429-locked model as 0% until the lock ends", async () => {
    const countFn = vi.fn(async ({ model }) => (model === "gemini-nano-banana-3" ? 7 : 1));
    const conn = { id: "c1", "modelLock_gemini-nano-banana-3": "2026-12-15T09:24:24.000Z" };
    const out = await applyAntigravityImageQuotaOverlay(conn, usage(), NOW, countFn);

    const nb = out.quotas["gemini-nano-banana-3"];
    expect(nb.displayName).toBe("Nano Banana 3 · 7 used");
    expect(nb.remainingPercentage).toBe(0);
    expect(nb.used).toBe(1000);
    expect(nb.resetAt).toBe("2026-12-15T09:24:24.000Z");

    const flash = out.quotas["gemini-3.1-flash-image"];
    expect(flash.displayName).toBe("Gemini 3.1 Flash Image · 1 used");
    expect(flash.remainingPercentage).toBe(99.8);

    expect(out.quotas["gemini-3.8-flash-high"].displayName).toBe("Gemini 3.8 Flash");
    expect(countFn).toHaveBeenCalledWith({
      provider: "antigravity", connectionId: "c1", model: "gemini-nano-banana-3",
      since: Date.parse(RESET) - ANTIGRAVITY_IMAGE_WINDOW_MS,
    });
  });

  it("ignores an expired lock", async () => {
    const conn = { id: "c1", "modelLock_gemini-nano-banana-3": "2026-12-15T01:00:00.000Z" };
    const out = await applyAntigravityImageQuotaOverlay(conn, usage(), NOW, async () => 0);
    expect(out.quotas["gemini-nano-banana-3"].remainingPercentage).toBe(99.8);
  });
});

describe("Antigravity quota card rows", () => {
  it("shows Nano Banana 3 as its own image row, not inside the Gemini family", () => {
    const rows = parseQuotaData("antigravity", usage());
    const names = rows.map((r) => r.modelKey);
    expect(names).toContain("gemini-nano-banana-3");
    expect(names).toContain("gemini-3.1-flash-image");
  });
});

describe("image adapters report provider usage", () => {
  it("antigravity reads usageMetadata", () => {
    expect(antigravity.extractUsage({ response: { usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 1290 } } }))
      .toEqual({ prompt_tokens: 12, completion_tokens: 1290, total_tokens: 1302 });
    expect(antigravity.extractUsage({ candidates: [] })).toBe(null);
  });

  it("openrouter reads chat usage", () => {
    expect(openrouter.extractUsage({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 1300 } }))
      .toEqual({ prompt_tokens: 20, completion_tokens: 1300, total_tokens: 1320 });
    expect(openrouter.extractUsage({ data: [] })).toBe(null);
  });
});
