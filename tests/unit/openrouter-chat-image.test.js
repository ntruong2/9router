import { describe, it, expect } from "vitest";
import { getImageAdapter, getImageInputSupport } from "../../open-sse/handlers/imageProviders/index.js";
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

  it("accepts edit input images only for the chat image models", () => {
    expect(getImageInputSupport("openrouter", "google/gemini-nano-banana-3")).toBe("multi");
    expect(getImageInputSupport("openrouter", "openai/gpt-image-1")).toBe(null);
    expect(getImageInputSupport("codex", "gpt-image-2")).toBe("multi");
  });

  it("sends reference images before the prompt as image_url parts", async () => {
    const raw = "A".repeat(120);
    const body = await adapter.buildBody("google/gemini-nano-banana-3", {
      prompt: "make it red",
      images: ["data:image/jpeg;base64,QUJD", raw, { image_url: { url: "data:image/webp;base64,WFla" } }],
    });
    expect(body.messages[0].content).toEqual([
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } },
      { type: "image_url", image_url: { url: `data:image/png;base64,${raw}` } },
      { type: "image_url", image_url: { url: "data:image/webp;base64,WFla" } },
      { type: "text", text: "make it red" },
    ]);
  });

  it("caps reference images at chatMaxInputImages", async () => {
    const images = Array.from({ length: 14 }, () => "data:image/png;base64,QUJD");
    const body = await adapter.buildBody("google/gemini-nano-banana-3", { prompt: "p", images });
    expect(body.messages[0].content.filter((p) => p.type === "image_url")).toHaveLength(10);
  });

  it("rejects a private-network reference URL instead of fetching it", async () => {
    await expect(
      adapter.buildBody("google/gemini-nano-banana-3", { prompt: "p", image: "http://127.0.0.1:20127/api/version" })
    ).rejects.toThrow(/rejected/);
  });
});
