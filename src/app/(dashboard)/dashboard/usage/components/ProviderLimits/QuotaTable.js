"use client";

import { useEffect, useMemo, useState } from "react";
import { formatResetTime, getRemainingPercentage } from "./utils";
import { windowLabel } from "../speedFilters";

const PAGE_SIZE = 10;

/**
 * Format reset time display (Today, 12:00 PM)
 */
function formatResetTimeDisplay(resetTime) {
  if (!resetTime) return null;

  try {
    const date = new Date(resetTime);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    let dayStr = "";
    if (date >= today && date < tomorrow) {
      dayStr = "Today";
    } else if (date >= tomorrow && date < new Date(tomorrow.getTime() + 24 * 60 * 60 * 1000)) {
      dayStr = "Tomorrow";
    } else {
      dayStr = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }

    const timeStr = date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

    return `${dayStr}, ${timeStr}`;
  } catch {
    return null;
  }
}

/**
 * Get color classes based on remaining percentage
 */
export function getColorClasses(remainingPercentage) {
  if (remainingPercentage > 70) {
    return {
      text: "text-green-700 dark:text-green-400",
      bg: "bg-green-500",
      bgLight: "bg-green-500/10",
      emoji: "🟢",
    };
  }

  if (remainingPercentage >= 30) {
    return {
      text: "text-orange-700 dark:text-orange-300",
      bg: "bg-orange-500",
      bgLight: "bg-orange-500/10",
      emoji: "🟡",
    };
  }

  return {
    text: "text-red-600 dark:text-red-400",
    bg: "bg-red-500",
    bgLight: "bg-red-500/10",
    emoji: "🔴",
  };
}

function sortQuotas(quotas, sortMode) {
  if (sortMode === "remaining-asc") {
    return [...quotas].sort((a, b) => a.remaining - b.remaining || a.name.localeCompare(b.name));
  }

  if (sortMode === "remaining-desc") {
    return [...quotas].sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name));
  }

  return quotas;
}

/**
 * Quota Table Component - Table-based display for quota data
 */
export default function QuotaTable({
  antigravity = false,
  quotas = [],
  compact = false,
  sortMode = "default",
  showSortLabel = false,
  onHideQuota = null,
}) {
  const [page, setPage] = useState(1);

  const normalizedQuotas = useMemo(
    () => quotas.map((quota, index) => ({
      ...quota,
      index,
      remaining: getRemainingPercentage(quota),
    })),
    [quotas],
  );

  const sortedQuotas = useMemo(
    () => sortQuotas(normalizedQuotas, sortMode),
    [normalizedQuotas, sortMode],
  );

  const totalPages = Math.max(1, Math.ceil(sortedQuotas.length / PAGE_SIZE));

  useEffect(() => {
    setPage(1);
  }, [sortMode, quotas]);

  useEffect(() => {
    setPage((currentPage) => Math.min(currentPage, totalPages));
  }, [totalPages]);

  if (!quotas || quotas.length === 0) {
    return null;
  }

  const currentPageRows = sortedQuotas.slice(
    (page - 1) * PAGE_SIZE,
    page * PAGE_SIZE,
  );
  const pageStart = sortedQuotas.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const pageEnd = Math.min(page * PAGE_SIZE, sortedQuotas.length);

  const columns = '@[440px]:grid-cols-[clamp(6rem,calc(100cqi-22rem),9.5rem)_minmax(0,1fr)_5.25rem_2rem] @[440px]:gap-x-1';
  const cellPad = compact ? `grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-2 gap-y-0.5 py-1 ${columns} @[440px]:py-0` : "flex gap-2 py-2 px-3";
  const nameText = compact ? "text-xs" : "text-sm";
  const resetPrimary = compact ? "text-xs tabular-nums" : "text-sm";
  const resetSecondary = compact ? "text-[10px] leading-tight" : "text-xs";
  const sortLabel = "Sorted by account remaining";
  const hasHideAction = typeof onHideQuota === "function";

  return (
    <div className="space-y-2">
      {showSortLabel && (
        <div className="flex justify-end">
          <div className="rounded-md border border-black/10 bg-black/[0.02] px-2 py-1 text-[10px] text-text-muted dark:border-white/10 dark:bg-white/[0.03]">
            {sortLabel}
          </div>
        </div>
      )}

      <div className="space-y-px">
        {currentPageRows.map((quota) => {
          const imageCount = antigravity && Number.isFinite(quota.localUsed) ? quota.localUsed : null;
          const name = imageCount == null ? quota.name : quota.name.replace(/ · \d+ used$/, '');
          const isUnlimited = quota.unlimited === true;
          const isCreditBalance = quota.isCreditBalance === true;
          // Percent-only upstreams are scaled to a synthetic total, so "58 / 100" only
          // repeats "42%" the other way round. Drop it and give the bar the room.
          const percentOnly = compact && !isUnlimited && !isCreditBalance && !quota.unit &&
            (quota.total === 100 || (antigravity && quota.total === 1000));
          const colors = isCreditBalance
            ? { text: "text-blue-600 dark:text-blue-400", bg: "bg-blue-500", bgLight: "bg-blue-500/10", emoji: "💰" }
            : getColorClasses(quota.colorPercentage ?? quota.remaining);
          // Qoder flags open-ended plans with `neverExpires` (its API reports a
          // year-9999 sentinel). Return "-"/"Never expires" rather than an empty
          // countdown: the render below branches on `countdown !== "-"`, so an
          // empty string would fall through to the "in " label.
          const countdown = quota.neverExpires ? "-" : formatResetTime(quota.resetAt);
          // Providers that expose a detail page but no per-bucket reset date
          // (Qoder add-on grants) get a pointer to it instead of a bare "N/A".
          const seeDetails = !quota.neverExpires && !quota.resetAt && Boolean(quota.detailUrl);
          const resetDisplay = quota.emptyMessage
            ? quota.emptyMessage
            : quota.neverExpires
            ? "Never expires"
            : seeDetails
              ? "See details"
              : formatResetTimeDisplay(quota.resetAt);
          const resetSecondaryText = seeDetails && quota.detailUrl ? quota.detailUrl : resetDisplay;
          // recurring defaults true: a missing flag means the quota
          // refreshes at resetAt. Bonus/one-shot packs set recurring:false
          // and their resetAt is a hard expiry, so word it as "expires".
          const recurring = quota.recurring !== false;
          const countdownLabel = recurring ? `in ${countdown}` : `expires in ${countdown}`;

          // "See details" rows are a link to the provider's own usage page —
          // used where the API exposes no per-bucket date (Qoder add-on grants).
          const renderResetCell = (className) =>
            seeDetails ? (
              <a
                href={quota.detailUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`${className} inline-flex items-center gap-0.5 hover:text-text-primary hover:underline`}
                title={`Open usage details: ${resetSecondaryText}`}
                aria-label={`Open usage details for ${quota.name}`}
              >
                {resetDisplay}
                <span className="material-symbols-outlined text-[12px]">open_in_new</span>
              </a>
            ) : (
              resetDisplay
            );

          return (
            <div
              key={`${quota.name}-${quota.index}`}
              className={`group/row items-center hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors ${cellPad}`}
            >
              {/* Name */}
              <div className={`flex min-w-0 items-center gap-1 ${compact?'':'w-36'}`}>
                {!compact && <span className="text-[10px] shrink-0">{colors.emoji}</span>}
                <span title={quota.name} className={`${nameText} font-semibold text-text-primary ${compact?'[overflow-wrap:anywhere]':'truncate'}`}>
                  {compact ? windowLabel(name) : name}
                </span>
                {imageCount != null && <span title={`${imageCount} images generated in this window`} className="inline-flex shrink-0 items-center gap-0.5 text-[11px] tabular-nums text-text-muted">
                  <span aria-hidden="true" className="material-symbols-outlined text-[13px]">image</span>
                  <span className="sr-only">Images generated: </span>{imageCount}
                </span>}
              </div>

              {/* Progress + used/total */}
              <div className={`min-w-0 flex-1 ${compact ? "col-span-2 col-start-1 row-start-2 flex items-center gap-2 @[440px]:col-span-1 @[440px]:col-start-2 @[440px]:row-start-1" : "space-y-1.5"}`}>
                {!isUnlimited && !isCreditBalance && (
                <div
                  role="progressbar"
                  aria-label={`${quota.name} remaining`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.max(0, Math.min(100, Math.round(quota.remaining)))}
                  className={`${compact ? "h-1 flex-1" : "h-1.5 border"} rounded-full overflow-hidden ${colors.bgLight} ${
                    quota.remaining === 0 ? "border-border" : "border-transparent"
                  }`}
                >
                  <div
                    className={`h-full transition-all duration-300 ${colors.bg}`}
                    style={{ width: `${Math.min(quota.remaining, 100)}%` }}
                  />
                </div>
                )}

                <div className={`flex items-center justify-between gap-1 min-w-0 text-xs ${compact && !isUnlimited && !isCreditBalance ? 'shrink-0' : ''}`}>
                  {!percentOnly && <span
                    className={`text-text-secondary tabular-nums ${compact ? 'min-w-0 [overflow-wrap:anywhere]' : 'truncate'} ${compact && !isUnlimited && !isCreditBalance ? 'w-[5.25rem] text-right' : ''}`}
                    title={
                      isUnlimited
                        ? `${quota.used.toLocaleString()} used · Unlimited`
                        : isCreditBalance
                        ? `Credit balance: ${quota.total.toFixed(2)} ${quota.currency || ""}`
                        : `${quota.used.toLocaleString()} / ${quota.total > 0 ? quota.total.toLocaleString() : "∞"}`
                    }
                  >
                    {isUnlimited
                      ? `${quota.used.toLocaleString()} used · Unlimited`
                      : isCreditBalance
                      ? `Credit: ${quota.total.toFixed(2)} ${quota.currency || ""}`
                      : `${quota.used.toLocaleString()} / ${quota.total > 0 ? quota.total.toLocaleString() : "∞"}${
                          quota.unit ? ` ${quota.unit}` : ""
                        }`}
                  </span>}
                  <span title={percentOnly ? `${100 - quota.remaining}% used` : undefined} className={`${percentOnly ? 'min-w-[3.75rem] text-right' : compact && !isCreditBalance ? 'min-w-10 text-right' : ''} font-semibold tabular-nums ${isUnlimited ? "text-green-600 dark:text-green-400" : isCreditBalance ? "text-blue-600 dark:text-blue-400" : colors.text} shrink-0`}>
                    {isUnlimited ? "Unlimited" : isCreditBalance ? "" : `${quota.remaining}%${percentOnly ? " left" : ""}`}
                  </span>
                </div>
              </div>

              {/* Reset time */}
              <div className={`min-w-0 shrink ${compact?'col-start-2 row-start-1 text-right @[440px]:col-start-3':''}`}>
                {countdown !== "-" || resetDisplay ? (
                  compact ? (
                    <div
                      className={`${resetPrimary} max-w-36 text-text-secondary [overflow-wrap:anywhere]`}
                      title={resetSecondaryText || ""}
                    >
                      {countdown !== "-" ? countdownLabel : renderResetCell(resetPrimary)}
                    </div>
                  ) : (
                    <div className="min-w-0 space-y-0.5">
                      {countdown !== "-" && (
                        <div className={`${resetPrimary} text-text-primary font-medium truncate`}>
                          {countdownLabel}
                        </div>
                      )}
                      {resetDisplay && (
                        <div className={`${resetSecondary} text-text-muted truncate`}>
                          {renderResetCell(resetSecondary)}
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className={`${resetPrimary} text-text-muted italic`}>N/A</div>
                )}
              </div>

              {/* Hide action */}
              {hasHideAction && (
                <button
                  type="button"
                  onClick={() => onHideQuota(quota)}
                  className={`inline-flex shrink-0 items-center justify-center rounded-full text-text-muted transition hover:bg-black/5 hover:text-text-primary focus-visible:opacity-100 group-hover/row:opacity-100 dark:hover:bg-white/5 [@media(hover:hover)]:opacity-45 ${compact ? "col-start-3 row-span-2 row-start-1 size-8 @[440px]:col-start-4 @[440px]:row-span-1" : "h-8 w-8"}`}
                  title="Hide this quota row"
                  aria-label={`Hide quota ${quota.name}`}
                >
                  <span className="material-symbols-outlined text-[15px]">
                    visibility_off
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {totalPages > 1 && (
        <div className="rounded-md border border-black/10 bg-black/[0.02] px-2 py-1.5 dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex items-center justify-between gap-2 text-[10px] text-text-muted">
            <span>
              Showing {pageStart}-{pageEnd} of {sortedQuotas.length}
            </span>
            <span>
              Page {page} / {totalPages}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
              disabled={page === 1}
              className="flex h-8 items-center rounded-md border border-border px-2 text-[10px] text-text-primary tabular-nums transition-colors hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-white/5"
            >
              Prev
            </button>
            <button
              type="button"
              onClick={() => setPage((currentPage) => Math.min(totalPages, currentPage + 1))}
              disabled={page === totalPages}
              className="flex h-8 items-center rounded-md border border-border px-2 text-[10px] text-text-primary tabular-nums transition-colors hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-white/5"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
