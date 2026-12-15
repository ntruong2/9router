// OpenRouter image adapter.
// Most OpenRouter image models use the OpenAI-compatible /images/generations
// endpoint (see openai.js). Models listed in imageConfig.chatImageModelPrefixes
// (Gemini / Nano Banana) only produce images through /chat/completions with
// `modalities: ["image","text"]`, returning them in message.images[].
import createOpenAIAdapter from "./openai.js";
import { nowSec, sizeToAspectRatio } from "./_base.js";
import { PROVIDER_MEDIA } from "../../providers/index.js";

const PROVIDER_ID = "openrouter";
const cfg = () => PROVIDER_MEDIA[PROVIDER_ID]?.imageConfig || {};
const base = createOpenAIAdapter(PROVIDER_ID);

export function isOpenRouterChatImageModel(model) {
  const prefixes = cfg().chatImageModelPrefixes || [];
  return typeof model === "string" && prefixes.some((p) => model.startsWith(p));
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
  buildBody: (model, body) => {
    if (!isOpenRouterChatImageModel(model)) return base.buildBody(model, body);
    return {
      model,
      messages: [{ role: "user", content: body.prompt }],
      modalities: ["image", "text"],
      image_config: { aspect_ratio: sizeToAspectRatio(body.size) },
      stream: false,
    };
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
