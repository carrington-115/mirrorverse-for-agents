import { describe, expect, it } from "vitest";

import { isModelAllowed, listNodeModels, replaceDisallowedModels } from "./access";
import { MODEL_DEFAULTS, MODEL_REGISTRY } from "./registry";

const nodes = [
  { id: "t", type: "trigger.manual", params: { model: "claude-opus-4-8" } },
  {
    id: "lm",
    type: "ai.language_model",
    params: { model: "gpt-6-sol", provider: "openai", maxTokens: 5 },
  },
  {
    id: "voice",
    type: "ai.voice_agent",
    params: { modelConnection: { model: "claude-opus-4-8", systemPrompt: "hi" } },
  },
  { id: "empty", type: "ai.language_model", params: {} },
];

describe("isModelAllowed", () => {
  it("allows exactly the free-tier models on the free plan", () => {
    for (const { id, tier } of MODEL_REGISTRY) {
      expect(isModelAllowed(id, "free"), id).toBe(tier === "free");
      expect(isModelAllowed(id, null), id).toBe(tier === "free");
      expect(isModelAllowed(id, "starter"), id).toBe(true);
    }
  });

  it("refuses unknown models on the free plan", () => {
    expect(isModelAllowed("made-up", "free")).toBe(false);
  });

  it("treats a dated snapshot like its base model", () => {
    expect(isModelAllowed("claude-opus-4-5-20251101", "free")).toBe(false);
  });
});

describe("listNodeModels", () => {
  it("reads language-model and voice-agent nodes only", () => {
    expect(listNodeModels(nodes)).toEqual([
      { nodeId: "lm", modelId: "gpt-6-sol" },
      { nodeId: "voice", modelId: "claude-opus-4-8" },
    ]);
  });
});

describe("replaceDisallowedModels", () => {
  it("swaps in an allowed default and keeps the other params", () => {
    const result = replaceDisallowedModels(nodes, (id) => isModelAllowed(id, "free"));
    expect(result.replaced.map((r) => r.nodeId)).toEqual(["lm", "voice"]);
    expect(result.nodes[1]?.params).toEqual({
      model: MODEL_DEFAULTS.agentNode,
      provider: "anthropic",
      maxTokens: 5,
    });
    expect(result.nodes[2]?.params).toEqual({
      modelConnection: {
        model: MODEL_DEFAULTS.voiceAgent,
        provider: "anthropic",
        systemPrompt: "hi",
      },
    });
    expect(listNodeModels(result.nodes).every((m) => isModelAllowed(m.modelId, "free"))).toBe(true);
  });

  it("changes nothing when every model is allowed", () => {
    const result = replaceDisallowedModels(nodes, () => true);
    expect(result).toEqual({ nodes, replaced: [] });
  });
});
