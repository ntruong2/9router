// Per-worker counters shared across Next route bundles. Keep only numeric totals.
const stats = globalThis[Symbol.for('9router.liveSpeed')] ??= {
  since: Date.now(), attempts: 0, errors: 0, fallbacks: 0,
};

export function recordAttempt(success, retry) {
  stats.attempts++;
  if (!success) stats.errors++;
  if (retry) stats.fallbacks++;
}

export function readLiveSpeed() {
  const load = globalThis[Symbol.for('9router.sessionLoad')];
  return {
    ...stats,
    running: load?.reservations.size ?? 0,
    waiting: load?.waiters.size ?? 0,
    errorRate: stats.attempts ? stats.errors / stats.attempts : null,
    fallbackRate: stats.attempts ? stats.fallbacks / stats.attempts : null,
  };
}
