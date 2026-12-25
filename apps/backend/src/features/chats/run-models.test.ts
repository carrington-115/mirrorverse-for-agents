import { isProOnlyModel, MODEL_DEFAULTS } from "@mirrorverse/agent";
import { describe, expect, it } from "vitest";

import { selectChatRunModels } from "./run-models";

const base = {
  requestedModel: undefined,
  requestedBuilderModel: undefined,
  storedModel: "gpt-5-nano",
  planId: "free",
};

describe("selectChatRunModels", () => {
  it.each(["claude-opus-4-5", "claude-opus-4-6", "claude-opus-4-7", "gpt-5"])(
    "refuses %s on the free plan",
    (requestedModel) => {
      expect(selectChatRunModels({ ...base, requestedModel })).toEqual({
        ok: false,
        blockedModel: requestedModel,
      });
    },
  );

  it("refuses a pro builder model on the free plan", () => {
    expect(
      selectChatRunModels({ ...base, requestedBuilderModel: "gpt-6-sol" }),
    ).toEqual({ ok: false, blockedModel: "gpt-6-sol" });
  });

  it("replaces a stored pro model with a free default", () => {
    const result = selectChatRunModels({
      ...base,
      storedModel: "claude-opus-4-7",
    });
    expect(result).toEqual({
      ok: true,
      model: MODEL_DEFAULTS.chat,
      builderModel: MODEL_DEFAULTS.chat,
    });
    expect(isProOnlyModel(MODEL_DEFAULTS.chat)).toBe(false);
  });

  it("uses the stored model on a paid plan", () => {
    expect(
      selectChatRunModels({
        ...base,
        planId: "pro",
        storedModel: "claude-opus-4-7",
      }),
    ).toMatchObject({ ok: true, model: "claude-opus-4-7" });
  });

  it("ignores an unknown builder model", () => {
    expect(
      selectChatRunModels({ ...base, requestedBuilderModel: "made-up" }),
    ).toMatchObject({ ok: true, builderModel: "gpt-5-nano" });
  });
});
