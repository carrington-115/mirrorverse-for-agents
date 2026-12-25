import type { Database } from "@mirrorverse/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DueCronWorkflow } from "./cron-repo";

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  checkRunLimit: vi.fn(),
  scheduleNewVersions: vi.fn(),
  findDueCronWorkflows: vi.fn(),
  findBusyWorkflows: vi.fn(),
  advanceSchedule: vi.fn(),
}));

vi.mock("@mirrorverse/env/backend", () => ({
  env: { CRON_CATCH_UP_MINUTES: 5 },
}));
vi.mock("../../inngest/client", () => ({ inngest: { send: mocks.send } }));
vi.mock("../../billing/run-limits", () => ({
  checkRunLimit: mocks.checkRunLimit,
}));
vi.mock("./cron-repo", () => ({
  scheduleNewVersions: mocks.scheduleNewVersions,
  findDueCronWorkflows: mocks.findDueCronWorkflows,
  findBusyWorkflows: mocks.findBusyWorkflows,
  advanceSchedule: mocks.advanceSchedule,
}));

import { dispatchDueCronWorkflows } from "./cron-dispatcher";

const db = {} as Database;
const NOW = new Date("2026-01-05T12:00:03Z");
const NOON = new Date("2026-01-05T12:00:00Z");

const due = (overlapPolicy: "skip" | "queue" = "skip"): DueCronWorkflow => ({
  workspaceId: "ws",
  workflowId: "wf",
  versionId: "v1",
  nextRunAt: NOON,
  trigger: {
    nodeId: "n",
    expression: "* * * * *",
    timezone: "UTC",
    overlapPolicy,
  },
});
const sentIds = () =>
  mocks.send.mock.calls.flatMap(([events]) =>
    (events as { id: string }[]).map((e) => e.id),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.checkRunLimit.mockResolvedValue({ ok: true });
  mocks.findBusyWorkflows.mockResolvedValue(new Set());
  mocks.findDueCronWorkflows.mockResolvedValue([due()]);
});

describe("dispatchDueCronWorkflows", () => {
  it("sends due runs and moves the schedule on", async () => {
    expect(await dispatchDueCronWorkflows(db, NOW)).toMatchObject({
      dispatched: 1,
    });
    expect(mocks.send.mock.calls[0]![0][0].data).toMatchObject({
      workflowId: "wf",
      triggerPayload: { scheduledAt: NOON.toISOString() },
    });
    expect(mocks.advanceSchedule).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ workflowId: "wf" }),
      new Date("2026-01-05T12:01:00Z"),
    );
  });

  it("reuses the event id when a later attempt repeats the run", async () => {
    mocks.advanceSchedule.mockRejectedValueOnce(new Error("db down"));
    await expect(dispatchDueCronWorkflows(db, NOW)).rejects.toThrow("db down");
    await dispatchDueCronWorkflows(db, new Date(NOW.getTime() + 20_000));
    const [first, second] = sentIds();
    expect(first).toBe(`cron:wf:${NOON.getTime() / 60_000}`);
    expect(second).toBe(first);
  });

  it("does not move the schedule on when sending fails", async () => {
    mocks.send.mockRejectedValue(new Error("inngest down"));
    await expect(dispatchDueCronWorkflows(db, NOW)).rejects.toThrow(
      "inngest down",
    );
    expect(mocks.advanceSchedule).not.toHaveBeenCalled();
  });

  it("skips an overlapping run but still moves on", async () => {
    mocks.findBusyWorkflows.mockResolvedValue(new Set(["wf"]));
    expect(await dispatchDueCronWorkflows(db, NOW)).toMatchObject({
      dispatched: 0,
      overlapping: 1,
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.advanceSchedule).toHaveBeenCalledOnce();
  });

  it("queues overlapping runs when asked to", async () => {
    mocks.findDueCronWorkflows.mockResolvedValue([due("queue")]);
    expect(await dispatchDueCronWorkflows(db, NOW)).toMatchObject({
      dispatched: 1,
    });
    expect(mocks.findBusyWorkflows).toHaveBeenCalledWith(db, [], NOW);
  });

  it("starts nothing for a workspace over its run limit", async () => {
    mocks.checkRunLimit.mockResolvedValue({ ok: false, message: "limit" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await dispatchDueCronWorkflows(db, NOW)).toMatchObject({
      dispatched: 0,
      overLimit: 1,
    });
    expect(mocks.advanceSchedule).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
