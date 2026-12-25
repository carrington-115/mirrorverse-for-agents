import type { Database } from "@mirrorverse/db";
import { describe, expect, it, vi } from "vitest";

vi.mock("@mirrorverse/db", () => ({
  and: vi.fn(),
  asc: vi.fn(),
  eq: vi.fn(),
  gte: vi.fn(),
  inArray: vi.fn(),
  sql: vi.fn(),
  schema: { workflows: {}, workflowVersions: {}, workflowRuns: {} },
}));

import { scheduleNewVersions } from "./cron-repo";

const NOW = new Date("2026-01-05T12:00:05Z");
const WINDOW = 5 * 60_000;

async function schedule(params: object, changedAt: string) {
  const row = {
    workflowId: "wf",
    versionId: "v2",
    changedAt: new Date(changedAt),
    document: { nodes: [{ id: "n", type: "trigger.cron", params }] },
  };
  const set = vi.fn((_values: object) => ({ where: async () => undefined }));
  const db = {
    select: () => ({
      from: () => ({
        innerJoin: () => ({ where: () => ({ limit: async () => [row] }) }),
      }),
    }),
    update: () => ({ set }),
  } as unknown as Database;
  await scheduleNewVersions(db, NOW, WINDOW);
  return set.mock.calls[0]![0];
}

describe("scheduleNewVersions", () => {
  const noon = { expression: "0 12 * * *" };

  it("keeps a run that came due just after activation", async () => {
    expect(await schedule(noon, "2026-01-05T11:59:30Z")).toMatchObject({
      nextRunAt: new Date("2026-01-05T12:00:00Z"),
      scheduledVersionId: "v2",
    });
  });

  it("does not catch up runs for a workflow activated long ago", async () => {
    expect(await schedule(noon, "2026-01-01T00:00:00Z")).toMatchObject({
      nextRunAt: new Date("2026-01-06T12:00:00Z"),
    });
  });

  it("marks an invalid schedule as handled, so it is not retried every minute", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(
      await schedule({ expression: "nope" }, "2026-01-01T00:00:00Z"),
    ).toMatchObject({
      nextRunAt: null,
      scheduledVersionId: "v2",
    });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
