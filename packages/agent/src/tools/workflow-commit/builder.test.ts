import { beforeEach, describe, expect, it, vi } from "vitest";

const { generateText } = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText,
}));

import type { StepUsageBreakdown } from "../../billing";

import { buildWorkflowDocument } from "./builder";
import { MAX_BUILDER_ATTEMPTS } from "./constants";

const MODEL = "claude-haiku-4-5";
const usage = { inputTokens: 1000, outputTokens: 200, totalTokens: 1200, cachedInputTokens: 100 };

interface GenerateArgs {
  readonly onStepFinish: (step: { usage: typeof usage }) => Promise<void>;
}

beforeEach(() => {
  generateText.mockReset();
});

describe("buildWorkflowDocument usage", () => {
  it("reports the summed usage of every failed attempt", async () => {
    // Attempts end without metadata, so each one fails validation.
    generateText.mockImplementation(async ({ onStepFinish }: GenerateArgs) => {
      await onStepFinish({ usage });
      await onStepFinish({ usage });
    });
    const onUsage = vi.fn();

    await expect(buildWorkflowDocument(MODEL, "x", undefined, { onUsage })).rejects.toThrow(
      /set_metadata/,
    );

    expect(onUsage).toHaveBeenCalledTimes(MAX_BUILDER_ATTEMPTS);
    const { breakdown } = onUsage.mock.calls[0]![0] as { breakdown: StepUsageBreakdown };
    expect(breakdown.entries.map((e) => [e.kind, e.quantity])).toEqual([
      ["llm_input", 1800],
      ["llm_input_cache_read", 200],
      ["llm_output", 400],
    ]);
  });

  it("reports the steps finished before the model call throws", async () => {
    generateText.mockImplementation(async ({ onStepFinish }: GenerateArgs) => {
      await onStepFinish({ usage });
      throw new Error("overloaded");
    });
    const onUsage = vi.fn();

    await expect(buildWorkflowDocument(MODEL, "x", undefined, { onUsage })).rejects.toThrow(
      /overloaded/,
    );
    expect(onUsage).toHaveBeenCalledTimes(MAX_BUILDER_ATTEMPTS);
  });
});

describe("buildWorkflowDocument tracing", () => {
  it("traces each attempt with the caller's ids", async () => {
    generateText.mockResolvedValue(undefined);
    await expect(
      buildWorkflowDocument(MODEL, "x", undefined, { traceMetadata: { chatId: "c1" } }),
    ).rejects.toThrow();
    const traces = generateText.mock.calls.map(([args]) => args.experimental_telemetry);
    expect(traces).toHaveLength(MAX_BUILDER_ATTEMPTS);
    expect(traces[0]).toMatchObject({
      isEnabled: true,
      functionId: "workflow-builder",
      metadata: { chatId: "c1", attempt: 1 },
    });
  });
});
