// Antigravity image-model quota overlay for the usage card.
//
// fetchAvailableModels reports one shared remainingFraction for every image model,
// but Google enforces a separate, much smaller hidden limit on some of them
// (gemini-nano-banana-3 ran out after ~7 images while the catalog still said 99%).
// So for each image row we add what 9router itself knows:
//   - how many images this connection made with the model in the current window
//     (successful /v1/images rows in usageHistory), shown in the row name;
//   - an active 429 model lock: the row drops to 0% and resets when the lock ends.
import { countConnectionRequestsSince } from "@/lib/db/index.js";

export const ANTIGRAVITY_IMAGE_WINDOW_MS = 5 * 60 * 60 * 1000;
const IMAGE_MODEL_KEY = /image|nano-banana/i;
const SUMMARY_KEY = /_(session|weekly)$|^group:/;

export function isAntigravityImageQuotaKey(key) {
  return typeof key === "string" && IMAGE_MODEL_KEY.test(key) && !SUMMARY_KEY.test(key);
}

export async function applyAntigravityImageQuotaOverlay(connection, usage, now = Date.now(), countFn = countConnectionRequestsSince) {
  if (!connection?.id || !usage?.quotas || typeof usage.quotas !== "object") return usage;
  for (const [key, quota] of Object.entries(usage.quotas)) {
    if (!quota || !isAntigravityImageQuotaKey(key)) continue;

    const resetAt = Date.parse(quota.resetAt);
    const windowStart = Number.isFinite(resetAt) && resetAt > now
      ? resetAt - ANTIGRAVITY_IMAGE_WINDOW_MS
      : now - ANTIGRAVITY_IMAGE_WINDOW_MS;
    let used = 0;
    try {
      used = await countFn({ provider: "antigravity", connectionId: connection.id, model: key, since: windowStart });
    } catch {
      used = 0;
    }
    const baseName = quota.displayName || key;
    quota.localUsed = used;
    quota.displayName = `${baseName} · ${used} used`;

    const lockUntil = Date.parse(connection[`modelLock_${key}`]);
    if (Number.isFinite(lockUntil) && lockUntil > now) {
      quota.used = quota.total || quota.used || 0;
      quota.remainingPercentage = 0;
      quota.resetAt = new Date(lockUntil).toISOString();
      quota.locked = true;
    }
  }
  return usage;
}
