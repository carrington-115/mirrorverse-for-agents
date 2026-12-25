import { describe, expect, it } from "vitest";

import { getHandlesForKind, isHandleVisible } from "./node-handles";

const visible = (connected: string[] = []) =>
  getHandlesForKind("ai.agent")
    .filter((h) => isHandleVisible(h, new Set(connected)))
    .map((h) => h.label);

describe("isHandleVisible", () => {
  it("hides agent slots the runtime ignores", () => {
    expect(visible()).toEqual(["Input", "Output", "Model", "KB"]);
  });

  it("keeps an ignored slot that an existing workflow already connects", () => {
    expect(visible(["ai_memory"])).toEqual(["Input", "Output", "Model", "Memory", "KB"]);
  });
});
