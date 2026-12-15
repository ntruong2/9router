import { describe, it, expect } from "vitest";
import { AntigravityExecutor } from "../../open-sse/executors/antigravity.js";
import { getModelsByProviderId } from "../../open-sse/config/providerModels.js";

describe("Antigravity Nano Banana 3", () => {
  it("is listed as an edit-capable image model", () => {
    const m = getModelsByProviderId("antigravity").find((x) => x.id === "gemini-nano-banana-3");
    expect(m?.kind).toBe("image");
    expect(m?.capabilities).toContain("edit");
  });

  it("builds an image_gen request (not a chat request) for gemini-nano-banana-3", () => {
    const ex = new AntigravityExecutor();
    const out = ex.transformRequest("gemini-nano-banana-3", {
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: "image/png", data: "QUJD" } }, { text: "make it red" }] }],
      imageConfig: { aspectRatio: "16:9" },
    }, false, { projectId: "p-1", email: "a@b.c" });
    expect(out.requestType).toBe("image_gen");
    expect(out.model).toBe("gemini-nano-banana-3");
    expect(out.request.generationConfig.imageConfig.aspectRatio).toBe("16:9");
    expect(out.request.contents[0].parts).toHaveLength(2);
    expect(ex.buildUrl("gemini-nano-banana-3", true)).not.toMatch(/streamGenerateContent/);
  });
});
