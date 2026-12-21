"use client";

import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import {formatUsageCost as fmtCost} from '@/shared/utils/usageGrouping';

const fmt = (n) => new Intl.NumberFormat().format(n || 0);

export default function OverviewCards({ stats }) {
  const missing=Object.values(stats.byModel||{}).filter(row=>row.unknownPrices);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 sm:gap-4">
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Total Requests</span>
        <span className="w-full truncate text-lg font-bold text-text-main tabular-nums xl:text-xl" title={fmt(stats.totalRequests)}>{fmt(stats.totalRequests)}</span>
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Total Input Tokens</span>
        <span className="w-full truncate text-lg font-bold text-primary tabular-nums xl:text-xl" title={fmt(stats.totalPromptTokens)}>{fmt(stats.totalPromptTokens)}</span>
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Cached Tokens</span>
        <span className="w-full truncate text-lg font-bold text-info tabular-nums xl:text-xl" title={fmt(stats.totalCachedTokens)}>{fmt(stats.totalCachedTokens)}</span>
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Output Tokens</span>
        <span className="w-full truncate text-lg font-bold text-success tabular-nums xl:text-xl" title={fmt(stats.totalCompletionTokens)}>{fmt(stats.totalCompletionTokens)}</span>
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Est. Cost</span>
        <span className="w-full truncate text-lg font-bold text-warning tabular-nums xl:text-xl">{missing.length && !stats.totalCost ? 'Unknown price' : `~${fmtCost(stats.totalCost)}${missing.length?' +':''}`}</span>
        <span className="text-[10px] text-text-muted">Estimated, not actual billing</span>
      </Card>
      {missing.length>0 && <details className="col-span-full break-words text-xs text-amber-800 dark:text-amber-300">
        <summary className="cursor-pointer py-2">Incomplete cost · {fmt(missing.reduce((n,r)=>n+r.unknownPrices,0))} requests excluded</summary>
        {missing.map(row=><p key={`${row.provider}/${row.rawModel}`}>{row.provider}/{row.rawModel} · {fmt(row.unknownPrices)}{row.missingTokenDetails?` (${fmt(row.missingTokenDetails)} missing token details)`:''}</p>)}
      </details>}
    </div>
  );
}

OverviewCards.propTypes = {
  stats: PropTypes.object.isRequired,
};
