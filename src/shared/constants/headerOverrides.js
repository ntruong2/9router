// Headers a per-provider override must never touch (lowercase): request structure,
// and every header that carries the account credential to an upstream.
export const BLOCKED_OVERRIDE_HEADERS = new Set([
  "host",
  "content-length",
  "content-type",
  "connection",
  "transfer-encoding",
  "authorization",
  "cookie",
  "x-api-key",
  "x-goog-api-key",
  "api-key",
]);
