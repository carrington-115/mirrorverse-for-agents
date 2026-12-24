import { ACTIVE_MODELS, MODEL_DEFAULTS, VOICE_MODELS } from "@mirrorverse/agent/models";
import { describe, expect, it } from "vitest";

import { CHAT_MODELS, DEFAULT_CHAT_MODEL } from "@/features/chat/config";

import { agentModelOptions, voiceModelOptions } from "./model-options";

describe("model pickers", () => {
  it("offers exactly the active registry models in chat", () => {
    expect(CHAT_MODELS.map((m) => m.id)).toEqual(ACTIVE_MODELS.map((m) => m.id));
    expect(CHAT_MODELS.some((m) => m.id === DEFAULT_CHAT_MODEL)).toBe(true);
  });

  it("does not duplicate a current model that is already offered", () => {
    expect(agentModelOptions("claude-opus-5-5")).toHaveLength(ACTIVE_MODELS.length);
    expect(voiceModelOptions(MODEL_DEFAULTS.voiceAgent)).toHaveLength(VOICE_MODELS.length);
  });

  it("keeps a saved legacy model visible by name", () => {
    expect(agentModelOptions("claude-opus-4-7")[0]).toEqual({
      value: "claude-opus-4-7",
      label: "Claude Opus 4.7",
      pro: true,
    });
  });

  it("marks an unregistered saved model as unsupported", () => {
    expect(voiceModelOptions("gemini-2.0-flash")[0]).toEqual({
      value: "gemini-2.0-flash",
      label: "gemini-2.0-flash (unsupported)",
      pro: false,
    });
  });
});
