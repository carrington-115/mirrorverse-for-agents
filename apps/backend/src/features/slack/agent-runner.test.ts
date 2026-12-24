import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkRunQuota: vi.fn(),
  checkRunLimit: vi.fn(),
  recordRunStarted: vi.fn(),
  interpretAgent: vi.fn(),
  getSlackAgentWorkflowDocument: vi.fn(),
}));

vi.mock("@mirrorverse/db", () => ({
  eq: vi.fn(),
  schema: { workflowRuns: {} },
}));
vi.mock("../workflows/runtime", () => ({
  CostTracker: class {
    getTotal() {
      return {};
    }
  },
  RunState: class {},
  ZERO_COST: {},
}));
vi.mock("../workflows/runtime/interpreters/agent", () => ({
  interpretAgent: mocks.interpretAgent,
}));
vi.mock("../workflows/runtime/step-writer", () => ({
  serializeError: vi.fn(),
}));
vi.mock("../workflows/repo", () => ({
  getSlackAgentWorkflowDocument: mocks.getSlackAgentWorkflowDocument,
}));
vi.mock("../billing/run-limits", () => ({
  checkRunLimit: mocks.checkRunLimit,
  recordRunStarted: mocks.recordRunStarted,
}));
vi.mock("../billing/run-quota", () => ({ checkRunQuota: mocks.checkRunQuota }));

import type { Database } from "@mirrorverse/db";

import { runSlackAgent } from "./agent-runner";

function fakeDb() {
  const inserted: Record<string, unknown>[] = [];
  const db = {
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        inserted.push(row);
        return { returning: async () => [{ id: "run_1" }] };
      },
    }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
  };
  return { db: db as unknown as Database, inserted };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSlackAgentWorkflowDocument.mockResolvedValue({
    workspaceId: "ws",
    workflowId: "wf",
    workflowVersionId: "v",
    document: { nodes: [{ id: "agent_1", type: "ai.agent" }] },
  });
  mocks.checkRunLimit.mockResolvedValue({ ok: true });
  mocks.checkRunQuota.mockResolvedValue(null);
  mocks.interpretAgent.mockResolvedValue({ output: "answer" });
});

describe("runSlackAgent quota", () => {
  it("records a failed run and never calls the model when over quota", async () => {
    const error = { kind: "quota_exceeded", message: "out of credits" };
    mocks.checkRunQuota.mockResolvedValue(error);
    const { db, inserted } = fakeDb();

    // The reply is visible to a whole Slack channel, so no billing details.
    const reply = await runSlackAgent(db, "hi");
    expect(reply).toMatch(/can't respond right now/);
    expect(reply).not.toContain("credits");

    expect(mocks.interpretAgent).not.toHaveBeenCalled();
    expect(inserted).toEqual([
      expect.objectContaining({
        status: "failed",
        triggerKind: "trigger.slack",
        error,
      }),
    ]);
  });

  it("answers when within quota", async () => {
    const { db, inserted } = fakeDb();
    expect(await runSlackAgent(db, "hi")).toBe("answer");
    expect(inserted[0]).toMatchObject({ status: "running" });
  });
});
