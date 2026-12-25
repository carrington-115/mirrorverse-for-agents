import { describe, expect, it, vi } from "vitest";
import { Vapi } from "@vapi-ai/server-sdk";
import { MODEL_REGISTRY, type ModelEntry } from "@mirrorverse/agent/models";
import type { VoiceAgentNode } from "@mirrorverse/types";

vi.mock("@mirrorverse/env/backend", () => ({ env: {} }));

import { appDetailsFromCause } from "../../lib/errors";

import { compileToVapiAssistant } from "./compile";
import { resolveVapiModel } from "./vapi-model";

const ENTRIES: readonly ModelEntry[] = MODEL_REGISTRY;

describe("resolveVapiModel", () => {
  it("only maps to ids the Vapi SDK knows", () => {
    const known: Record<string, readonly string[]> = {
      anthropic: Object.values(Vapi.AnthropicModelModel),
      openai: Object.values(Vapi.OpenAiModelModel),
    };
    for (const { id, provider, vapiId } of ENTRIES) {
      if (vapiId) expect(known[provider], id).toContain(vapiId);
    }
  });

  it("sends Vapi's dated id for Haiku 4.5, however it was stored", () => {
    const expected = {
      provider: "anthropic",
      model: "claude-haiku-4-5-20251001",
    };
    expect(resolveVapiModel("claude-haiku-4-5")).toEqual(expected);
    expect(resolveVapiModel("claude-haiku-4-5-20251001")).toEqual(expected);
  });

  it.each(["claude-opus-4-7", "claude-opus-4-8", "gpt-6-sol", "made-up"])(
    "rejects %s with the models that would work",
    (modelId) => {
      let thrown: unknown;
      try {
        resolveVapiModel(modelId);
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toMatchObject({ code: "BAD_REQUEST" });
      expect(appDetailsFromCause((thrown as Error).cause)).toMatchObject({
        reason: "unsupported_voice_model",
        modelId,
        supportedModels: expect.arrayContaining(["claude-haiku-4-5"]),
      });
    },
  );
});

describe("compileToVapiAssistant", () => {
  const node: VoiceAgentNode = {
    direction: "inbound",
    firstMessage: "Hi",
    endCallPhrases: ["bye"],
    maxDurationSec: 300,
    // The stored provider can disagree with the model; the registry decides.
    modelConnection: {
      provider: "openai",
      model: "claude-haiku-4-5",
      systemPrompt: "Help.",
    },
    toolsEndpoint: { tools: [], serverUrl: "https://example.com" },
    voiceEntry: { provider: "elevenlabs", voiceId: "v", model: "m" },
  };

  it("uses the resolved model and always sends the tool list", () => {
    expect(
      compileToVapiAssistant(node, "https://example.com/hook").model,
    ).toMatchObject({
      provider: "anthropic",
      model: "claude-haiku-4-5-20251001",
      tools: [],
    });
  });
});
