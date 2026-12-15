// OpenRouter image adapter.
// Most OpenRouter image models use the OpenAI-compatible /images/generations
// endpoint (see openai.js). Models listed in imageConfig.chatImageModelPrefixes
// (Gemini / Nano Banana) only produce images through /chat/completions with
// `modalities: ["image","text"]`, returning them in message.images[].
import createOpenAIAdapter from "./openai.js";
import { nowSec, sizeToAspectRatio, inlineInputImageUrl } from "./_base.js";
import { PROVIDER_MEDIA } from "../../providers/index.js";

const PROVIDER_ID = "openrouter";
const cfg = () => PROVIDER_MEDIA[PROVIDER_ID]?.imageConfig || {};
const base = createOpenAIAdapter(PROVIDER_ID);

export function isOpenRouterChatImageModel(model) {
  const prefixes = cfg().chatImageModelPrefixes || [];
  return typeof model === "string" && prefixes.some((p) => model.startsWith(p));
}

// /v1/images/edits input: chat image models take reference images, the
// /images/generations models do not (null → the edit is rejected up front).
export function openRouterImageInputSupport(model) {
  return isOpenRouterChatImageModel(model) ? "multi" : null;
}

function imageRef(input) {
  if (input && typeof input === "object") {
    return (typeof input.image_url === "string" ? input.image_url : input.image_url?.url) || input.url || input.b64_json || input.data;
  }
  return input;
}

// data URI or http(s) URL (downloaded SSRF-guarded by inlineInputImageUrl) → data URI;
// a bare base64 string is assumed PNG.
async function toDataUri(input) {
  const value = await inlineInputImageUrl(imageRef(input));
  if (typeof value !== "string" || !value) return null;
  if (value.startsWith("data:image/")) return value;
  if (/^[A-Za-z0-9+/]/.test(value) && value.length > 100) return `data:image/png;base64,${value}`;
  return null;
}

async function buildChatContent(body) {
  const inputs = [body.images, body.image]
    .flatMap((v) => (Array.isArray(v) ? v : v ? [v] : []))
    .slice(0, cfg().chatMaxInputImages || 10);
  const urls = (await Promise.all(inputs.map(toDataUri))).filter(Boolean);
  if (urls.length === 0) return body.prompt;
  return [
    ...urls.map((url) => ({ type: "image_url", image_url: { url } })),
    { type: "text", text: body.prompt },
  ];
}

function imageFromUrl(url) {
  if (typeof url !== "string" || !url) return null;
  const m = url.match(/^data:image\/[^;]+;base64,(.+)$/);
  if (m) return { b64_json: m[1] };
  if (/^https?:\/\//i.test(url)) return { url };
  return null;
}

export default {
  buildUrl: (model, creds, body) =>
    isOpenRouterChatImageModel(model) ? cfg().chatBaseUrl : base.buildUrl(model, creds, body),
  buildHeaders: (creds) => base.buildHeaders(creds),
  imageInputSupport: openRouterImageInputSupport,
  buildBody: async (model, body) => {
    if (!isOpenRouterChatImageModel(model)) return base.buildBody(model, body);
    return {
      model,
      messages: [{ role: "user", content: await buildChatContent(body) }],
      modalities: ["image", "text"],
      image_config: { aspect_ratio: sizeToAspectRatio(body.size) },
      stream: false,
    };
  },
  extractUsage: (responseBody) => {
    const u = responseBody?.usage;
    if (!u || !Array.isArray(responseBody?.choices)) return null;
    const prompt = Number(u.prompt_tokens) || 0;
    const completion = Number(u.completion_tokens) || 0;
    return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
  },
  normalize: (responseBody, prompt) => {
    if (!Array.isArray(responseBody?.choices)) return base.normalize(responseBody, prompt);
    const images = responseBody.choices
      .flatMap((c) => c?.message?.images || [])
      .map((img) => imageFromUrl(img?.image_url?.url || img?.url))
      .filter(Boolean);
    // Same empty-result shape as the Gemini adapter: no image, the model's text as revised_prompt.
    const text = responseBody.choices[0]?.message?.content;
    return {
      created: nowSec(),
      data: images.length > 0 ? images : [{ b64_json: "", revised_prompt: typeof text === "string" && text ? text : prompt }],
    };
  },
};
