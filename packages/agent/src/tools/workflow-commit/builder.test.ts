import { beforeEach, describe, expect, it, vi } from "vitest";

const { generateText } = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText,
}));

import type { StepUsageBreakdown } from "../../billing";

import { PALETTE_ENTRIES } from "../../schemas";
import { MIRRORPILOT_SYSTEM_PROMPT, WORKFLOW_DOCUMENT_BUILDER_PROMPT } from "../../system-prompt";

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

describe("inactive node types", () => {
  const INACTIVE_NAMES = [
    "ai.memory",
    "ai.output_parser",
    "core.respond_to_webhook",
    "ai_memory",
    'ai_tool"',
    "ai_outputParser",
    "github_mcp",
  ];

  it.each(INACTIVE_NAMES)("never tells a model about %s", (name) => {
    expect(MIRRORPILOT_SYSTEM_PROMPT).not.toContain(name);
    expect(WORKFLOW_DOCUMENT_BUILDER_PROMPT).not.toContain(name);
  });

  it("are not offered in the palette", () => {
    const kinds = PALETTE_ENTRIES.map((e) => e.kind);
    for (const name of INACTIVE_NAMES) expect(kinds).not.toContain(name);
  });

  it("are refused by the builder tools and left out of the document", async () => {
    interface Tools {
      readonly set_metadata: { execute: (input: unknown) => unknown };
      readonly add_node: { execute: (input: unknown) => { ok: boolean; error?: string } };
      readonly add_connection: { execute: (input: unknown) => { ok: boolean; error?: string } };
    }
    const narration = "n";
    const position = { x: 0, y: 0 };
    const results: { ok: boolean; error?: string }[] = [];
    generateText.mockImplementation(async ({ tools }: { tools: Tools }) => {
      const node = (id: string, type: string, params = {}) =>
        tools.add_node.execute({ node: { id, type, position, params }, narration });
      const connect = (from: string, to: string, port: string) =>
        tools.add_connection.execute({
          connection: { from, fromPort: port, to, toPort: port },
          narration,
        });
      tools.set_metadata.execute({ kind: "automation", title: "T", narration });
      node("t", "trigger.manual");
      node("agent", "ai.agent");
      node("tool", "core.tool_call", { mcpServerId: "composio", toolName: "SLACK_X" });
      connect("t", "agent", "main");
      connect("agent", "tool", "main");
      results.push(
        node("mem", "ai.memory"),
        node("parser", "ai.output_parser"),
        node("reply", "core.respond_to_webhook"),
        node("custom", "core.tool_call", { mcpServerId: "my_server", toolName: "x" }),
        connect("tool", "agent", "ai_tool"),
        connect("tool", "agent", "ai_memory-in"),
      );
    });

    const { document } = await buildWorkflowDocument(MODEL, "x");

    for (const result of results) {
      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/yet/) });
    }
    expect(document.nodes.map((n) => n.id)).toEqual(["t", "agent", "tool"]);
    expect(document.connections).toHaveLength(2);
  });
});
