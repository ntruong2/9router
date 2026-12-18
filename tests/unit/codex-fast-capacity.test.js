import { describe, expect, it } from "vitest";
import { CodexExecutor } from "../../open-sse/executors/codex.js";
import { getModelUpstreamId, getProviderModels } from "../../open-sse/config/providerModels.js";

function streamFromText(text) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
}

describe("Codex fast tier and capacity handling", () => {
  it.each(["low", "medium", "high"])("routes the Fast alias while retaining %s reasoning", effort => {
    const id = "gpt-6.3-astra[1m](fast)";
    const combined = `gpt-6.3-astra[1m](fast-${effort})`;
    expect(getModelUpstreamId("cx", id)).toBe("gpt-6.3-astra");
    expect(getModelUpstreamId("cx", combined)).toBe(`gpt-6.3-astra(${effort})`);
    expect(getModelUpstreamId("cx", `${id}(${effort})`)).toBe(`gpt-6.3-astra(${effort})`);
    const body = new CodexExecutor().transformRequest(`${id}(${effort})`, {
      model: getModelUpstreamId("cx", id), input: "hello", reasoning: { effort },
    }, true, {});
    expect(body).toMatchObject({ model: "gpt-6.3-astra", service_tier: "priority", reasoning: { effort } });
    expect(new CodexExecutor().transformRequest(combined, { model: "gpt-6.3-astra", input: "hi" }, true, {}).service_tier).toBe("priority");
  });

  it("keeps normal requests unchanged and excludes review and media from Fast", () => {
    const models = getProviderModels("cx");
    const fast = models.filter(m => m.id.endsWith("(fast)"));
    expect(fast.some(m => m.id === "gpt-6.3-astra(fast)")).toBe(true);
    expect(fast.every(m => !m.quotaFamily && !m.kind && !m.id.endsWith("(fast)(fast)"))).toBe(true);
    const executor = new CodexExecutor();
    expect(executor.transformRequest("gpt-reserve(fast)", { input: "hi" }, true, {})).toMatchObject({ model: "gpt-reserve", service_tier: "priority" });
    expect(executor.transformRequest("gpt-reserve", { input: "hi" }, true, {}).service_tier).toBeUndefined();
  });
  it("maps Codex fast tier to priority and max reasoning to xhigh", () => {
    const executor = new CodexExecutor();
    const body = executor.transformRequest("gpt-reserve", {
      model: "gpt-reserve",
      input: "hi",
      reasoning_effort: "max",
      service_tier: "fast",
    }, true, {});

    expect(body.service_tier).toBe("priority");
    expect(body.reasoning.effort).toBe("xhigh");
  });

  it("uses ChatGPT workspace header fallback", () => {
    const executor = new CodexExecutor();
    const headers = executor.buildHeaders({
      accessToken: "token",
      connectionId: "conn_1",
      providerSpecificData: { chatgptAccountId: "acct_1" },
    });

    expect(headers["ChatGPT-Account-ID"]).toBe("acct_1");
  });

  it("classifies 200-SSE model capacity as account fallback", async () => {
    const executor = new CodexExecutor();
    const response = new Response(streamFromText([
      "event: error",
      'data: {"error":{"message":"Selected model is at capacity. Please try a different model."}}',
      "",
    ].join("\n")), {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });

    const peek = await executor._peekSseTransientError(response);
    expect(peek.accountFallback).toBe(true);
    expect(peek.message).toBe("Selected model is at capacity. Please try a different model.");
  });

  it("reassembles normal SSE after peeking", async () => {
    const executor = new CodexExecutor();
    const text = [
      "event: response.output_text.delta",
      'data: {"type":"response.output_text.delta","delta":"OK"}',
      "",
    ].join("\n");
    const response = new Response(streamFromText(text), {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });

    const peek = await executor._peekSseTransientError(response);
    expect(peek.matched).toBeNull();
    await expect(new Response(peek.replacementBody).text()).resolves.toBe(text);
  });
});

describe("Codex reasoning normalization", () => {
  it.each([
    ["gpt-5.6-sol", "max", "max"],
    ["gpt-5.6-sol", "ultra", "ultra"],
    ["gpt-5.6-terra", "max", "max"],
    ["gpt-5.6-terra", "ultra", "ultra"],
    ["gpt-5.6-luna", "max", "max"],
    ["gpt-5.6-luna", "ultra", "max"],
  ])("normalizes %s effort %s to %s", (model, effort, expected) => {
    const body = new CodexExecutor().transformRequest(model, {
      model,
      input: "hi",
      reasoning: { effort },
    }, true, {});

    expect(body.reasoning.effort).toBe(expected);
  });

  it("resolves review models before applying the reasoning matrix", () => {
    const body = new CodexExecutor().transformRequest("gpt-5.6-terra-review", {
      model: "gpt-5.6-terra-review",
      input: "hi",
      reasoning_effort: "ultra",
    }, true, {});

    expect(body.model).toBe("gpt-5.6-terra");
    expect(body.reasoning.effort).toBe("ultra");
  });
});
