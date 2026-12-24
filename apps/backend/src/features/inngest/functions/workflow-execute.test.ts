import type { RunError } from "@mirrorverse/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkRunQuota: vi.fn(),
  wasQuotaFailureNotifiedToday: vi.fn(),
  recordRunStarted: vi.fn(),
  walkGraph: vi.fn(),
  sendWorkflowFailureEmail: vi.fn(),
  sendFirstWorkflowEmail: vi.fn(),
}));

vi.mock("@mirrorverse/db", () => ({
  and: vi.fn(),
  count: vi.fn(),
  eq: vi.fn(),
  schema: {
    workflowRuns: { table: "runs" },
    workflowVersions: { table: "versions" },
    workflows: { table: "workflows" },
    workspaceEnvVars: { table: "env" },
    workspaces: { table: "workspaces" },
    userProfiles: { table: "profiles" },
  },
}));
vi.mock("../client", () => ({
  inngest: { createFunction: (_config: unknown, handler: unknown) => handler },
}));
vi.mock("../events", () => ({ workflowExecuteEvent: {} }));
vi.mock("../../billing/run-quota", () => ({
  checkRunQuota: mocks.checkRunQuota,
  wasQuotaFailureNotifiedToday: mocks.wasQuotaFailureNotifiedToday,
}));
vi.mock("../../billing/run-limits", () => ({
  recordRunStarted: mocks.recordRunStarted,
}));
vi.mock("../../workflows/runtime/graph-walker", () => ({
  walkGraph: mocks.walkGraph,
}));
vi.mock("../../notifications/email", () => ({
  sendWorkflowFailureEmail: mocks.sendWorkflowFailureEmail,
  sendFirstWorkflowEmail: mocks.sendFirstWorkflowEmail,
}));

import type { Database } from "@mirrorverse/db";

import { ZERO_COST } from "../../workflows/runtime/cost-tracker";
import { makeWorkflowExecuteFunction } from "./workflow-execute";

const QUOTA_ERROR: RunError = {
  nodeId: null,
  kind: "quota_exceeded",
  message: "out of credits",
  stack: null,
  retriable: false,
};

const ROWS: Record<string, unknown[]> = {
  versions: [{ document: { name: "wf", nodes: [], connections: [] } }],
  runs: [{ startedAt: new Date(), value: 5 }],
  workflows: [{ name: "My workflow" }],
  env: [],
  workspaces: [{ ownerId: "owner" }],
  profiles: [{ email: "o@example.com", fullName: "O", emailOptOut: false }],
};

function fakeDb() {
  const inserted: Record<string, unknown>[] = [];
  const updated: Record<string, unknown>[] = [];
  const db = {
    select: () => ({
      from: ({ table }: { table: string }) => ({
        where: () =>
          Object.assign(Promise.resolve(ROWS[table]), {
            limit: async () => ROWS[table],
          }),
      }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        inserted.push(row);
        return { returning: async () => [{ id: "run_1" }] };
      },
    }),
    update: () => ({
      set: (row: Record<string, unknown>) => {
        updated.push(row);
        return { where: async () => undefined };
      },
    }),
  };
  return { db: db as unknown as Database, inserted, updated };
}

async function execute(triggerKind: string) {
  const { db, inserted, updated } = fakeDb();
  const handler = makeWorkflowExecuteFunction(db) as unknown as (
    ctx: unknown,
  ) => Promise<unknown>;
  const result = await handler({
    event: {
      id: "evt",
      data: {
        workspaceId: "ws",
        workflowId: "wf",
        workflowVersionId: "v",
        triggerNodeId: "t",
        triggerKind,
        triggerPayload: {},
      },
    },
    step: { run: (_id: string, fn: () => unknown) => fn() },
  });
  return { result, inserted, updated };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkRunQuota.mockResolvedValue(null);
  mocks.wasQuotaFailureNotifiedToday.mockResolvedValue(false);
  mocks.walkGraph.mockResolvedValue({
    status: "succeeded",
    totalCost: ZERO_COST,
  });
});

describe("workflow.execute quota", () => {
  it.each(["trigger.manual", "trigger.cron", "trigger.webhook"])(
    "records a failed run and executes nothing when a %s run is over quota",
    async (triggerKind) => {
      mocks.checkRunQuota.mockResolvedValue(QUOTA_ERROR);

      const { result, inserted, updated } = await execute(triggerKind);

      expect(mocks.checkRunQuota).toHaveBeenCalledWith(expect.anything(), "ws");
      expect(mocks.walkGraph).not.toHaveBeenCalled();
      expect(result).toEqual({ runId: "run_1", status: "failed" });
      expect(inserted).toEqual([
        expect.objectContaining({
          triggerKind,
          status: "failed",
          error: QUOTA_ERROR,
          durationMs: 0,
          finishedAt: expect.any(Date),
        }),
      ]);
      expect(updated).toEqual([]);
      expect(mocks.sendWorkflowFailureEmail).toHaveBeenCalledWith(
        "o@example.com",
        "My workflow",
        "out of credits",
        "run_1",
      );
    },
  );

  it("does not email again when a run was already blocked today", async () => {
    mocks.checkRunQuota.mockResolvedValue(QUOTA_ERROR);
    mocks.wasQuotaFailureNotifiedToday.mockResolvedValue(true);
    await execute("trigger.cron");
    expect(mocks.sendWorkflowFailureEmail).not.toHaveBeenCalled();
  });

  it("runs the workflow when within quota", async () => {
    const { result, inserted, updated } = await execute("trigger.manual");
    expect(mocks.walkGraph).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ runId: "run_1", status: "succeeded" });
    expect(inserted[0]).toMatchObject({ status: "running", error: null });
    expect(updated[0]).toMatchObject({ status: "succeeded" });
  });

  it("still emails every ordinary failure", async () => {
    mocks.walkGraph.mockRejectedValue(new Error("node blew up"));
    await execute("trigger.cron");
    expect(mocks.wasQuotaFailureNotifiedToday).not.toHaveBeenCalled();
    expect(mocks.sendWorkflowFailureEmail).toHaveBeenCalledWith(
      "o@example.com",
      "My workflow",
      "node blew up",
      "run_1",
    );
  });
});
