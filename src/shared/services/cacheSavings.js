function cacheReads(tokens) {
  const count = tokens?.cached_tokens ?? tokens?.cache_read_input_tokens;
  return Number.isFinite(count) && count>0 ? count : 0;
}

export function readDiscount(tokens, pricing) {
  const count = cacheReads(tokens);
  if (!count || !Number.isFinite(pricing?.input) || !Number.isFinite(pricing?.cached) ||
      pricing.input<=0 || pricing.cached<0) return null;
  return count * Math.max(0,pricing.input-pricing.cached) / 1e6;
}

export function cacheSavings(rows) {
  let cached=0, priced=0, usd=0;
  for (const row of rows) {
    const count = cacheReads(row.tokens);
    cached += count;
    if (count && Number.isFinite(row.meta?.discount)) {
      priced += count;
      usd += row.meta.discount;
    }
  }
  return {cached,priced,usd:priced ? usd : null};
}
