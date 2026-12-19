import { expect, it } from "vitest";
import { translateRequest } from "../../open-sse/translator/index.js";
import { ChatGptExecutor } from "../../open-sse/executors/chatgpt.js";

it.each(["low", "medium", "high", "none"])("sends %s effort in ChatGPT Responses format", (effort) => {
  const model = "gpt-6.3-astra";
  const translated = translateRequest("openai", "openai-responses", model, {
    model, messages: [{ role: "user", content: "hi" }], reasoning_effort: effort,
  }, true, {}, "chatgpt");
  const body = new ChatGptExecutor().transformRequest(model, translated);
  expect(body).not.toHaveProperty("reasoning_effort");
  if (effort === "none") expect(body).not.toHaveProperty("reasoning");
  else expect(body.reasoning?.effort).toBe(effort);
});
