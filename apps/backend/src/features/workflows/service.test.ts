import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkRunLimit: vi.fn(),
  send: vi.fn(),
}));

vi.mock("../inngest/client", () => ({ inngest: { send: mocks.send } }));
vi.mock("../inngest/events", () => ({
  workflowExecuteEvent: { create: (data: unknown) => ({ data }) },
}));
vi.mock("../billing/run-limits", () => ({
  checkRunLimit: mocks.checkRunLimit,
}));
vi.mock("../webhooks/webhook-endpoints-repo", () => ({}));
vi.mock("./deploy-validation", () => ({}));
vi.mock("./repo", () => ({
  getWorkflowForWorkspace: async () => ({ id: "wf" }),
  getLatestVersion: async () => ({
    id: "v",
    document: { nodes: [{ id: "t", type: "trigger.manual" }] },
  }),
}));

import type { Database } from "@mirrorverse/db";

import { workflowsService } from "./service";

const ctx = { db: {} as Database, workspaceId: "ws", userId: "u" };

beforeEach(() => vi.clearAllMocks());

describe("workflowsService.run", () => {
  it("dispatches a manual run within the plan's run limit", async () => {
    mocks.checkRunLimit.mockResolvedValue({ ok: true });
    await workflowsService.run(ctx, { workflowId: "wf" });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("refuses to dispatch past the plan's run limit", async () => {
    mocks.checkRunLimit.mockResolvedValue({ ok: false, message: "limit" });
    await expect(
      workflowsService.run(ctx, { workflowId: "wf" }),
    ).rejects.toThrow("limit");
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
