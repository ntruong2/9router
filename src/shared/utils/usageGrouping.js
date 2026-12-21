export function formatUsageCost(value) {
  if(value>0 && value<0.0001) return '<$0.0001';
  return `$${(value||0).toFixed(value>0 && value<0.01?4:2)}`;
}

const costFields = ['inputCost', 'cachedCost', 'outputCost'];

export function usageCostCells(item) {
  const prefix = item.estimatedRequests ? '~' : '';
  const amounts = costFields.map(field => item[field] == null ? '—' : prefix + formatUsageCost(item[field]));
  const total = item.totalCost ?? item.cost ?? 0;
  let label = total === 0 && item.totalTokens > 0 ? 'Free' : prefix + formatUsageCost(total);
  let note = '';
  if (item.incompleteSplit) {
    note = costFields.some(field => item[field] != null) ? 'Partial breakdown' : 'No breakdown';
  }
  if (item.unknownPrices) {
    const reason = !item.missingTokenDetails ? 'Unknown price'
      : item.missingTokenDetails === item.unknownPrices ? 'Missing token details' : 'Missing prices and token details';
    if (total) note = note ? `${note} · ${reason}` : reason;
    else label = reason;
  }
  return [...amounts, label, note];
}

export const USAGE_VALUE_COLUMNS = {
  tokens: [
    { field: "promptTokens", label: "Input" },
    { field: "cachedTokens", label: "Cached" },
    { field: "completionTokens", label: "Output" },
    { field: "totalTokens", label: "Total" },
  ],
  costs: [
    { field: "inputCost", label: "Input" },
    { field: "cachedCost", label: "Cached" },
    { field: "outputCost", label: "Output" },
    { field: "cost", label: "Total" },
  ],
};

export function sortData(dataMap, pendingMap = {}, sortBy, sortOrder) {
  return Object.entries(dataMap || {})
    .map(([key, data]) => {
      const totalTokens = (data.promptTokens || 0) + (data.completionTokens || 0);
      const totalCost = data.cost || 0;
      const recorded = costFields.reduce((sum, field) => sum + (data[field] ?? 0), 0);
      const incompleteSplit = Math.abs(recorded - totalCost) >= 1e-8;
      return { ...data, key, totalTokens, totalCost, incompleteSplit, pending: pendingMap[key] || 0 };
    })
    .sort((a, b) => compareValues(a[sortBy], b[sortBy], sortOrder));
}

export function getGroupKey(item, keyField) {
  switch (keyField) {
    case "rawModel": return item.rawModel || "Unknown Model";
    case "accountName": return item.accountName || `Account ${item.connectionId?.slice(0, 8)}...` || "Unknown Account";
    case "keyName": return item.apiKeyMasked ? `${item.keyName} (${item.apiKeyMasked})` : item.keyName || "Unknown Key";
    case "endpoint": return item.endpoint || "Unknown Endpoint";
    default: return item[keyField] || "Unknown";
  }
}

export function groupDataByKey(data, keyField) {
  if (!Array.isArray(data)) return [];
  const groups = {};
  data.forEach((item) => {
    const gk = getGroupKey(item, keyField);
    if (!groups[gk]) {
      groups[gk] = {
        groupKey: gk,
        summary: { requests: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0, cost: 0, lastUsed: null, pending: 0 },
        items: [],
      };
    }
    const s = groups[gk].summary;
    s.requests += item.requests || 0;
    s.promptTokens += item.promptTokens || 0;
    s.completionTokens += item.completionTokens || 0;
    s.cachedTokens += item.cachedTokens || 0;
    s.totalTokens += item.totalTokens || 0;
    s.cost += item.cost || 0;
    if (item.unknownPrices) s.unknownPrices=(s.unknownPrices||0)+item.unknownPrices;
    if (item.missingTokenDetails) s.missingTokenDetails=(s.missingTokenDetails||0)+item.missingTokenDetails;
    if (item.estimatedRequests) s.estimatedRequests=(s.estimatedRequests||0)+item.estimatedRequests;
    if (item.incompleteSplit) s.incompleteSplit=true;
    for (const field of costFields) {
      if (item[field] != null) s[field] = (s[field] ?? 0) + item[field];
    }
    s.pending += item.pending || 0;
    if (item.lastUsed && (!s.lastUsed || new Date(item.lastUsed) > new Date(s.lastUsed))) {
      s.lastUsed = item.lastUsed;
    }
    groups[gk].items.push(item);
  });
  return Object.values(groups);
}

function compareValues(valA, valB, sortOrder) {
  const missA = valA === null || valA === undefined;
  const missB = valB === null || valB === undefined;
  if (missA || missB) {
    if (missA && missB) return 0;
    return (missA ? -1 : 1) * (sortOrder === "asc" ? 1 : -1);
  }
  if (typeof valA === "string") valA = valA.toLowerCase();
  if (typeof valB === "string") valB = valB.toLowerCase();
  if (valA < valB) return sortOrder === "asc" ? -1 : 1;
  if (valA > valB) return sortOrder === "asc" ? 1 : -1;
  return 0;
}

export function buildUsageGroups(dataMap, pendingMap, sortBy, sortOrder, keyField) {
  const groups = groupDataByKey(sortData(dataMap, pendingMap, sortBy, sortOrder), keyField);
  if (sortBy === keyField) {
    return groups.sort((a, b) => compareValues(a.groupKey, b.groupKey, sortOrder));
  }
  if (groups.length && (costFields.includes(sortBy) || Object.hasOwn(groups[0].summary, sortBy))) {
    return groups.sort((a, b) => compareValues(a.summary[sortBy], b.summary[sortBy], sortOrder));
  }
  return groups;
}
