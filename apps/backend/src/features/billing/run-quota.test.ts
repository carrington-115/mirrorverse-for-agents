import { beforeEach, describe, expect, it, vi } from "vitest";

const { checkCreditQuota, QuotaExceededError, gte, lt } = vi.hoisted(() => ({
  gte: vi.fn(),
  lt: vi.fn(),
  checkCreditQuota: vi.fn(),
  QuotaExceededError: class extends Error {
    used = 300;
    limit = 200;
  },
}));

vi.mock("@mirrorverse/db", () => {
  const op = vi.fn();
  return {
    and: op,
    eq: op,
    gte,
    lt,
    ne: op,
    sql: op,
    schema: { workflowRuns: {} },
  };
});
vi.mock("./enforcement", () => ({ checkCreditQuota, QuotaExceededError }));

import type { Database } from "@mirrorverse/db";

import { checkRunQuota, wasQuotaFailureNotifiedToday } from "./run-quota";

const db = {} as Database;

beforeEach(() => {
  checkCreditQuota.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("checkRunQuota", () => {
  it("allows a run within quota", async () => {
    checkCreditQuota.mockResolvedValue(undefined);
    expect(await checkRunQuota(db, "ws")).toBeNull();
  });

  it("returns a typed, non-retriable error over quota", async () => {
    checkCreditQuota.mockRejectedValue(new QuotaExceededError());
    expect(await checkRunQuota(db, "ws")).toMatchObject({
      kind: "quota_exceeded",
      retriable: false,
    });
  });

  it("allows the run when the check itself fails", async () => {
    checkCreditQuota.mockRejectedValue(new Error("db down"));
    expect(await checkRunQuota(db, "ws")).toBeNull();
  });
});

describe("wasQuotaFailureNotifiedToday", () => {
  function dbReturning(rows: { id: string }[]) {
    const limit = async () => rows;
    return {
      select: () => ({ from: () => ({ where: () => ({ limit }) }) }),
    } as unknown as Database;
  }

  const startedAt = new Date("2026-10-15T13:30:00.000Z");

  it("only looks at earlier runs from the same UTC day", async () => {
    await wasQuotaFailureNotifiedToday(dbReturning([]), "ws", startedAt);
    expect(gte.mock.lastCall?.[1]).toEqual(
      new Date("2026-10-15T00:00:00.000Z"),
    );
    expect(lt.mock.lastCall?.[1]).toBe(startedAt);
  });

  it("reports whether an earlier blocked run exists", async () => {
    expect(
      await wasQuotaFailureNotifiedToday(dbReturning([]), "ws", startedAt),
    ).toBe(false);
    expect(
      await wasQuotaFailureNotifiedToday(
        dbReturning([{ id: "x" }]),
        "ws",
        startedAt,
      ),
    ).toBe(true);
  });
});
