import { describe, it, expect } from "vitest";
import { getSnapshotRemainingPercentage } from "../../src/shared/services/smartQuota.js";

const NOW = Date.parse("2026-12-15T05:00:00Z");
const H = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

describe("getSnapshotRemainingPercentage (Quota available/exhausted filter)", () => {
  it("returns the lowest remaining % of a fresh snapshot", () => {
    const snap = { fetchedAt: iso(NOW - H), quotas: [
      { key: "5h", remainingPercentage: 45, resetAt: iso(NOW + 4 * H) },
      { key: "weekly", remainingPercentage: 83, resetAt: iso(NOW + 100 * H) },
    ] };
    expect(getSnapshotRemainingPercentage(snap, NOW)).toBe(45);
  });

  it("ignores a weeks-old snapshot (usage API stopped answering)", () => {
    const snap = { fetchedAt: "2026-11-24T03:15:13.955Z", quotas: [
      { key: "weekly (7d)", remainingPercentage: 81, resetAt: "2026-11-28T01:00:00.779Z" },
    ] };
    expect(getSnapshotRemainingPercentage(snap, NOW)).toBe(null);
  });

  it("ignores a recent snapshot whose window has already reset", () => {
    const snap = { fetchedAt: iso(NOW - 6 * H), quotas: [
      { key: "5h", remainingPercentage: 0, resetAt: iso(NOW - H) },
    ] };
    expect(getSnapshotRemainingPercentage(snap, NOW)).toBe(null);
  });

  it("returns null for missing or empty snapshots", () => {
    expect(getSnapshotRemainingPercentage(null, NOW)).toBe(null);
    expect(getSnapshotRemainingPercentage({ fetchedAt: iso(NOW), quotas: [] }, NOW)).toBe(null);
  });
});
