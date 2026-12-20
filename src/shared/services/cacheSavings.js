import {effectiveRates} from '../../../open-sse/providers/pricing.js';

function cacheReads(tokens) {
  const count = tokens?.cached_tokens ?? tokens?.cache_read_input_tokens;
  return Number.isFinite(count) && count>0 ? count : 0;
}

export function readDiscount(tokens, pricing, timestamp) {
  if (pricing) pricing=effectiveRates(pricing,tokens?.prompt_tokens ?? tokens?.input_tokens,timestamp);
  const count = cacheReads(tokens);
  if (!count || !Number.isFinite(pricing?.input) || !Number.isFinite(pricing?.cached) ||
      pricing.input<=0 || pricing.cached<0) return null;
  const imageHits=pricing.imageInput==null ? 0 : tokens.image_input_tokens===tokens.prompt_tokens ? count : tokens.cached_image_tokens ?? 0;
  const textDiscount=(count-imageHits)*Math.max(0,pricing.input-pricing.cached);
  return (textDiscount+(imageHits ? imageHits*Math.max(0,pricing.imageInput-pricing.imageCached) : 0))/1e6;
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
