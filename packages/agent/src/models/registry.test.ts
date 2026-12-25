import { describe, expect, it } from "vitest";

import { breakdownStepUsage } from "../billing";

import {
  ACTIVE_MODELS,
  MODEL_DEFAULTS,
  MODEL_REGISTRY,
  UnknownModelError,
  VOICE_MODELS,
  findModel,
  getModelPrice,
  isProOnlyModel,
  isSupportedModel,
  providerForModel,
} from "./registry";
import { resolveModel } from "./resolve";

describe("registry invariants", () => {
  it("has no duplicate ids", () => {
    const ids = MODEL_REGISTRY.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("prices every model in every category", () => {
    for (const { id, price } of MODEL_REGISTRY) {
      for (const value of Object.values(price)) expect(value, id).toBeGreaterThan(0);
    }
  });

  it("registers every default", () => {
    for (const id of Object.values(MODEL_DEFAULTS)) expect(isSupportedModel(id), id).toBe(true);
  });

  it("keeps every default a workspace can run on the free tier", () => {
    const { vision: _internal, ...defaults } = MODEL_DEFAULTS;
    for (const id of Object.values(defaults)) expect(isProOnlyModel(id), id).toBe(false);
  });

  it("offers the default chat and voice models in their pickers", () => {
    expect(ACTIVE_MODELS.some((m) => m.id === MODEL_DEFAULTS.chat)).toBe(true);
    expect(VOICE_MODELS.some((m) => m.id === MODEL_DEFAULTS.voiceAgent)).toBe(true);
  });

  it("offers only voice models that Vapi can run", () => {
    for (const { id, vapiId } of VOICE_MODELS) expect(vapiId, id).toBeTruthy();
  });
});

describe("lookups", () => {
  it("resolves ids already stored in chats and workflows", () => {
    for (const id of ["claude-opus-4-7", "claude-sonnet-4-6", "gpt-4o", "gpt-4o-mini"]) {
      expect(findModel(id)?.status, id).toBe("legacy");
    }
  });

  it("ignores a dated snapshot suffix", () => {
    expect(getModelPrice("claude-haiku-4-5-20251001")).toEqual(getModelPrice("claude-haiku-4-5"));
  });

  it.each(["claude-haiku-9", "o3-mini", "", "constructor"])("rejects unknown id %j", (id) => {
    expect(isSupportedModel(id)).toBe(false);
    expect(isProOnlyModel(id)).toBe(false);
    expect(() => getModelPrice(id)).toThrow(UnknownModelError);
    expect(() => providerForModel(id)).toThrow(UnknownModelError);
    expect(() => resolveModel(id)).toThrow(UnknownModelError);
  });

  it("resolves every registered model to an SDK model", () => {
    for (const { id } of MODEL_REGISTRY) expect(resolveModel(id)).toMatchObject({ modelId: id });
  });
});

describe("consumers", () => {
  it("never bills an unknown model at another model's price", () => {
    const usage = { inputTokens: 10, outputTokens: 10, totalTokens: 20 };
    expect(() => breakdownStepUsage(usage as never, "claude-haiku-9")).toThrow(UnknownModelError);
  });
});
