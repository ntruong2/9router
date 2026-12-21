import { describe, expect, it } from "vitest";
import { buildUsageGroups, USAGE_VALUE_COLUMNS, usageCostCells } from "@/shared/utils/usageGrouping.js";

it('shows recorded amounts only, even when a group includes unsplit charges', () => {
  const [group] = buildUsageGroups({
    a: {rawModel:'m', promptTokens:100, cost:6, inputCost:2, cachedCost:0, outputCost:1},
    b: {rawModel:'m', promptTokens:10, cost:4},
  }, {}, 'cost', 'desc', 'rawModel');
  expect(group.summary).toMatchObject({inputCost:2, cachedCost:0, outputCost:1, cost:10});
  expect(usageCostCells(group.summary)).toEqual(['$2.00','$0.00','$1.00','$10.00','Partial breakdown']);
  expect(usageCostCells(group.items[1])).toEqual(['—','—','—','$4.00','No breakdown']);
});

it('distinguishes missing rates, missing tokens and a measured zero', () => {
  expect(usageCostCells({cost:3,inputCost:2,cachedCost:0,outputCost:1})).toEqual(['$2.00','$0.00','$1.00','$3.00','']);
  expect(usageCostCells({unknownPrices:2,missingTokenDetails:2})).toEqual(['—','—','—','Missing token details','']);
  expect(usageCostCells({unknownPrices:1})[3]).toBe('Unknown price');
  expect(usageCostCells({unknownPrices:2,missingTokenDetails:1,cost:2,inputCost:2}).slice(3)).toEqual(['$2.00','Missing prices and token details']);
});

const groupOrder = (groups) => groups.map(({ groupKey }) => groupKey);

const groupingColumns = ["keyName", "rawModel", "accountName", "endpoint"];

describe.each(groupingColumns)("Usage grouped by %s", (column) => {
  const data = {
    a1: { [column]: "alice", requests: 2, cost: 26 },
    a2: { [column]: "alice", requests: 2, cost: 34 },
    b1: { [column]: "bob", requests: 3, cost: 50 },
    c1: { [column]: "carol", requests: 1, cost: 1 },
  };
  const build = (field, order) => buildUsageGroups(data, {}, field, order, column);

  it("ranks by the displayed total cost in both directions", () => {
    expect(build("cost", "desc").map(({ groupKey, summary }) => [groupKey, summary.cost]))
      .toEqual([["alice", 60], ["bob", 50], ["carol", 1]]);
    expect(groupOrder(build("cost", "asc"))).toEqual(["carol", "bob", "alice"]);
  });

  it("ranks by total requests, not the largest detail row", () => {
    expect(groupOrder(build("requests", "desc"))).toEqual(["alice", "bob", "carol"]);
  });
});

describe("Usage table sort fields", () => {
  it("wires Costs view input and output headers to cost fields", () => {
    expect(USAGE_VALUE_COLUMNS.costs.map(({ field }) => field))
      .toEqual(["inputCost", "cachedCost", "outputCost", "cost"]);
  });

  it("preserves detail sorting while sorting the group summaries", () => {
    const groups = buildUsageGroups({
      a: { keyName: "alice", requests: 2 },
      b: { keyName: "alice", requests: 1 },
    }, {}, "requests", "asc", "keyName");
    expect(groups[0].items.map(({ key }) => key)).toEqual(["b", "a"]);
  });

  it("keeps first-row ordering for a detail-only column", () => {
    const groups = buildUsageGroups({
      a: { keyName: "alice", rawModel: "model-b" },
      b: { keyName: "bob", rawModel: "model-a" },
    }, {}, "rawModel", "asc", "keyName");
    expect(groupOrder(groups)).toEqual(["bob", "alice"]);
  });

  it("orders missing last-used values before dates when ascending and after when descending", () => {
    const data = {
      a: { keyName: "alice", lastUsed: "2026-01-02" },
      b: { keyName: "bob", lastUsed: null },
      c: { keyName: "carol", lastUsed: "2026-01-03" },
    };
    expect(groupOrder(buildUsageGroups(data, {}, "lastUsed", "asc", "keyName")))
      .toEqual(["bob", "alice", "carol"]);
    expect(groupOrder(buildUsageGroups(data, {}, "lastUsed", "desc", "keyName")))
      .toEqual(["carol", "alice", "bob"]);
  });

  it("orders displayed group names rather than raw account names", () => {
    const data = {
      a: { accountName: "Zed" },
      b: { connectionId: "example-connection" },
    };
    expect(groupOrder(buildUsageGroups(data, {}, "accountName", "asc", "accountName")))
      .toEqual(["Account example-...", "Zed"]);
  });

  it.each(["inputCost", "outputCost"])("ranks by summed %s rather than token count", (field) => {
    const data = {
      a1: { keyName: "alice", promptTokens: 60, completionTokens: 60, cost: 60, inputCost:30, outputCost:30 },
      a2: { keyName: "alice", promptTokens: 60, completionTokens: 60, cost: 60, inputCost:30, outputCost:30 },
      b1: { keyName: "bob", promptTokens: 100, completionTokens: 100, cost: 200, inputCost:100, outputCost:100 },
    };
    expect(groupOrder(buildUsageGroups(data, {}, field, "desc", "keyName"))).toEqual(["bob", "alice"]);
  });
});
