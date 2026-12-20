export function routingPatch(provider, before, after) {
  const patch = {};
  for (const key of ['sessionPin','groupSessions','adaptiveConcurrency','sessionMaxConcurrent','imageMaxConcurrent']) {
    if (provider !== 'all' && before[key] !== after[key]) patch[key] = {[provider]:after[key]};
  }
  for (const key of ['smartQuotaUse','smartQuotaForecast','smartQuotaAlerts','smartQuotaBackgroundRefresh','imageQueueTimeoutMs']) {
    if (before[key] !== after[key]) patch[key] = after[key];
  }
  return patch;
}
