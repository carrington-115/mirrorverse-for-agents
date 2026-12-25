import { generateText, tool } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { MODEL_REGISTRY } from "./registry";
import { buildRequestOptions } from "./request-options";
import { resolveModel } from "./resolve";

// These tests read the HTTP request the SDK would send, because the SDK rewrites
// settings for models it knows and passes them through for models it doesn't.
interface SentRequest {
  readonly url: string;
  readonly body: Record<string, unknown>;
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test");
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 400 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function capture(modelId: string, thinking: boolean): Promise<SentRequest> {
  await generateText({
    model: resolveModel(modelId),
    prompt: "hi",
    tools: { ping: tool({ inputSchema: z.object({}) }) },
    maxRetries: 0,
    ...buildRequestOptions(modelId, { maxOutputTokens: 1024, temperature: 0, thinking }),
  }).catch(() => undefined);
  const [url, init] = fetchMock.mock.lastCall!;
  return {
    url: String(url),
    body: JSON.parse(String(init?.body)) as Record<string, unknown>,
  };
}

const byProvider = (provider: string) =>
  MODEL_REGISTRY.filter((m) => m.provider === provider).map((m) => m.id);

describe("requests to Anthropic", () => {
  it.each(byProvider("anthropic"))("%s: sends the thinking form it accepts", async (id) => {
    const { body } = await capture(id, true);
    const budget = ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-opus-4-5"].includes(id);
    expect(body.thinking).toMatchObject({ type: budget ? "enabled" : "adaptive" });
    expect(body).not.toHaveProperty("temperature");
  });

  it.each(byProvider("anthropic"))("%s: sends temperature only when accepted", async (id) => {
    const { body } = await capture(id, false);
    const accepts = /-4-[56]$/.test(id);
    expect("temperature" in body).toBe(accepts);
    expect(body).not.toHaveProperty("thinking");
  });

  it("leaves room for reasoning on models that always reason", async () => {
    expect((await capture("claude-sonnet-5-5", false)).body.max_tokens).toBe(9024);
    expect((await capture("claude-haiku-4-5", false)).body.max_tokens).toBe(1024);
  });
});

describe("requests to OpenAI", () => {
  it.each(byProvider("openai").filter((id) => id.startsWith("gpt-6")))(
    "%s: uses the Responses API, which its tools need",
    async (id) => {
      const { url, body } = await capture(id, true);
      expect(url).toMatch(/\/responses$/);
      expect(body).toMatchObject({
        store: false,
        include: ["reasoning.encrypted_content"],
        max_output_tokens: 9024,
      });
      expect(body).not.toHaveProperty("temperature");
    },
  );

  it.each(["gpt-5", "gpt-5-mini", "gpt-5-nano"])(
    "%s: stays on Chat Completions with reasoning-model parameters",
    async (id) => {
      const { url, body } = await capture(id, true);
      expect(url).toMatch(/\/chat\/completions$/);
      expect(body.max_completion_tokens).toBe(9024);
      expect(body).not.toHaveProperty("max_tokens");
      expect(body).not.toHaveProperty("temperature");
    },
  );

  it("keeps GPT-4o within its output limit", () => {
    expect(buildRequestOptions("gpt-4o", { maxOutputTokens: 32_000, temperature: 0 })).toEqual({
      maxOutputTokens: 16_384,
      temperature: 0,
    });
  });
});
