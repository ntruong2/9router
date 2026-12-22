// Shared helpers for image provider adapters
import { fetchImageAsBase64 } from "../../translator/concerns/image.js";

export const POLL_INTERVAL_MS = 1500;
export const POLL_TIMEOUT_MS = 120000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Map OpenAI size to provider-specific aspect ratio
export function sizeToAspectRatio(size) {
  if (!size || typeof size !== "string") return "1:1";
  const map = {
    "1024x1024": "1:1",
    "1024x1792": "9:16",
    "1792x1024": "16:9",
    "1024x1536": "2:3",
    "1536x1024": "3:2",
  };
  return map[size] || "1:1";
}

// Fetch URL → base64 (for providers returning image URLs)
export async function urlToBase64(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch image: ${res.status}`);
  const buf = await res.arrayBuffer();
  return Buffer.from(buf).toString("base64");
}

// Caller-supplied input image URLs are downloaded through the SSRF-hardened fetcher
// (public IPs only with DNS pinned, no redirects, size cap, magic-byte check), so an
// edit request can't make the server read internal hosts. urlToBase64 above is only
// for result URLs returned by the provider itself.
const isHttpUrl = (value) => typeof value === "string" && /^https?:\/\//i.test(value.trim());

function inputUrlRejected() {
  const err = new Error("Input image URL was rejected: it must be a public http(s) URL that returns an image of at most 10MB");
  err.status = 400; // request-scoped: must not put the account on cooldown
  return err;
}

// http(s) URL -> data URI; any other value is returned unchanged.
export async function inlineInputImageUrl(value) {
  if (!isHttpUrl(value)) return value;
  const fetched = await fetchImageAsBase64(value.trim());
  if (!fetched) throw inputUrlRejected();
  return fetched.url;
}

// http(s) URL -> raw base64 (no data: prefix).
export async function inputUrlToBase64(url) {
  const dataUri = await inlineInputImageUrl(url);
  return dataUri.slice(dataUri.indexOf(",") + 1);
}

const isTokenCount = (value) => Number.isSafeInteger(value) && value >= 0;

// Keep the original payload for API responses, but persist only verified counters.
export function readImageUsage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const input = raw.input_tokens ?? raw.prompt_tokens ?? raw.promptTokenCount;
  const output = raw.output_tokens ?? raw.completion_tokens ?? raw.candidatesTokenCount;
  if (!isTokenCount(input) || !isTokenCount(output)) return null;

  const tokens = { prompt_tokens: input, completion_tokens: output };
  const total = raw.total_tokens ?? raw.totalTokenCount ?? (input + output);
  const cached = raw.input_tokens_details?.cached_tokens ?? raw.prompt_tokens_details?.cached_tokens ?? raw.cachedContentTokenCount;
  const reasoning = raw.output_tokens_details?.reasoning_tokens ?? raw.completion_tokens_details?.reasoning_tokens ?? raw.thoughtsTokenCount;
  if (isTokenCount(total)) tokens.total_tokens = total;
  if (isTokenCount(cached)) tokens.cached_tokens = cached;
  if (isTokenCount(reasoning)) tokens.reasoning_tokens = reasoning;
  // Image input is priced separately from text; keep the split only when it adds up.
  const details = raw.input_tokens_details;
  if (isTokenCount(details?.image_tokens) && details.image_tokens + details.text_tokens === input) {
    tokens.image_input_tokens = details.image_tokens;
    const hits = details.cached_tokens_details?.image_tokens;
    if (isTokenCount(hits)) tokens.cached_image_tokens = hits;
  }
  return { reported: raw, tokens };
}

export function nowSec() {
  return Math.floor(Date.now() / 1000);
}
