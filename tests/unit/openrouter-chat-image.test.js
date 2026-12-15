import { describe, it, expect } from "vitest";
import { getImageAdapter } from "../../open-sse/handlers/imageProviders/index.js";
import { isOpenRouterChatImageModel } from "../../open-sse/handlers/imageProviders/openrouter.js";
import { getModelsByProviderId } from "../../open-sse/config/providerModels.js";

const adapter = getImageAdapter("openrouter");

describe("OpenRouter Nano Banana (chat-completions images)", () => {
  it("routes Gemini image models to chat completions with image modality", async () => {
    expect(isOpenRouterChatImageModel("google/gemini-nano-banana-3")).toBe(true);
    expect(adapter.buildUrl("google/gemini-nano-banana-3", { apiKey: "k" })).toBe(
      "https://openrouter.ai/api/v1/chat/completions"
    );
    const body = await adapter.buildBody("google/gemini-nano-banana-3", { prompt: "a banana", size: "1792x1024" });
    expect(body).toEqual({
      model: "google/gemini-nano-banana-3",
      messages: [{ role: "user", content: "a banana" }],
      modalities: ["image", "text"],
      image_config: { aspect_ratio: "16:9" },
      stream: false,
    });
    expect(adapter.buildHeaders({ apiKey: "k" }).Authorization).toBe("Bearer k");
  });

  it("keeps other OpenRouter image models on /images/generations", async () => {
    expect(isOpenRouterChatImageModel("openai/gpt-image-1")).toBe(false);
    expect(adapter.buildUrl("openai/gpt-image-1", {})).toBe("https://openrouter.ai/api/v1/images/generations");
    const body = await adapter.buildBody("openai/gpt-image-1", { prompt: "x" });
    expect(body.prompt).toBe("x");
    expect(body.messages).toBeUndefined();
  });

  it("normalizes message.images data URIs to b64_json", () => {
    const out = adapter.normalize({
      choices: [{ message: { content: "", images: [{ type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } }] } }],
    }, "p");
    expect(out.data).toEqual([{ b64_json: "QUJD" }]);
    expect(typeof out.created).toBe("number");
  });

  it("returns the empty-image shape when the model answers with text only", () => {
    const out = adapter.normalize({ choices: [{ message: { content: "cannot draw that" } }] }, "p");
    expect(out.data).toEqual([{ b64_json: "", revised_prompt: "cannot draw that" }]);
  });

  it("lists Nano Banana 3 for gemini and openrouter as image models", () => {
    const g = getModelsByProviderId("gemini").find((m) => m.id === "gemini-nano-banana-3");
    const o = getModelsByProviderId("openrouter").find((m) => m.id === "google/gemini-nano-banana-3");
    expect(g?.kind).toBe("image");
    expect(o?.kind).toBe("image");
  });
});
