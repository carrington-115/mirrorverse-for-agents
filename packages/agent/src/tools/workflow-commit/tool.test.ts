import type { Database } from "@mirrorverse/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { buildWorkflowDocument, persistWorkflow } = vi.hoisted(() => ({
  buildWorkflowDocument: vi.fn(),
  persistWorkflow: vi.fn(),
}));
vi.mock("./builder", () => ({ buildWorkflowDocument }));
vi.mock("./persistence", () => ({
  checkCanStartNewWorkflow: vi.fn(),
  getLatestVersionForChat: async () => null,
  persistWorkflow,
}));

import { isModelAllowed } from "../../models/access";
import { MODEL_DEFAULTS } from "../../models/registry";

import { makeWorkflowCommitTool } from "./tool";

function commit(planId: string) {
  const { execute } = makeWorkflowCommitTool({
    db: {} as Database,
    userId: "u",
    workspaceId: "ws",
    chatId: "c",
    isModelAllowed: (id) => isModelAllowed(id, planId),
  });
  return execute?.(
    { summary: "s", intent: "i", startNewWorkflow: false },
    { toolCallId: "t", messages: [] },
  );
}

beforeEach(() => {
  buildWorkflowDocument.mockResolvedValue({
    kind: "automation",
    document: {
      name: "wf",
      nodes: [{ id: "lm", type: "ai.language_model", params: { model: "claude-opus-4-7" } }],
      connections: [],
    },
  });
  persistWorkflow.mockReset().mockResolvedValue({
    workflowId: "wf",
    workflowVersionId: "v",
    versionNumber: 1,
  });
});

describe("workflow_commit usage", () => {
  it("hands the usage callback to the builder", async () => {
    const onUsage = vi.fn();
    const { execute } = makeWorkflowCommitTool({
      db: {} as Database,
      userId: "u",
      workspaceId: "ws",
      chatId: "c",
      onUsage,
    });
    await execute?.(
      { summary: "s", intent: "i", startNewWorkflow: false },
      { toolCallId: "t", messages: [] },
    );
    expect(buildWorkflowDocument.mock.lastCall?.[3]).toMatchObject({ onUsage });
  });
});

describe("workflow_commit model access", () => {
  it("saves a free model in place of a pro one and says so", async () => {
    const result = await commit("free");
    expect(persistWorkflow.mock.lastCall?.[0].document.nodes[0].params.model).toBe(
      MODEL_DEFAULTS.agentNode,
    );
    expect(result).toMatchObject({
      ok: true,
      notice: expect.stringContaining("claude-opus-4-7"),
    });
  });

  it("keeps the model on a paid plan", async () => {
    const result = await commit("pro");
    expect(persistWorkflow.mock.lastCall?.[0].document.nodes[0].params.model).toBe(
      "claude-opus-4-7",
    );
    expect(result).not.toHaveProperty("notice");
  });
});
