import type { WorkflowDocument } from "@mirrorverse/types";
import { describe, expect, it } from "vitest";

import {
  nextRunAfter,
  planDueRuns,
  readCronTrigger,
  type CronTrigger,
} from "./cron-schedule";

const WINDOW = 5 * 60_000;
const at = (time: string) => new Date(`2026-01-05T${time}Z`);
const trigger = (overrides: Partial<CronTrigger> = {}): CronTrigger => ({
  nodeId: "n",
  expression: "* * * * *",
  timezone: "UTC",
  overlapPolicy: "queue",
  ...overrides,
});
const times = (dates: readonly Date[]) =>
  dates.map((d) => d.toISOString().slice(11, 19));

describe("readCronTrigger", () => {
  const doc = (params: object) =>
    ({
      nodes: [{ id: "n", type: "trigger.cron", params }],
    }) as unknown as WorkflowDocument;

  it("defaults to UTC and skipping", () => {
    expect(readCronTrigger(doc({ expression: "0 9 * * *" }))).toEqual(
      trigger({ expression: "0 9 * * *", overlapPolicy: "skip" }),
    );
  });

  it("reads the queue policy and ignores unknown ones", () => {
    const policy = (overlapPolicy: string) =>
      readCronTrigger(doc({ expression: "* * * * *", overlapPolicy }))
        ?.overlapPolicy;
    expect(policy("queue")).toBe("queue");
    expect(policy("cancel")).toBe("skip");
  });

  it("returns null without an expression", () => {
    expect(readCronTrigger(doc({}))).toBeNull();
  });
});

describe("nextRunAfter", () => {
  it("uses the timezone", () => {
    const daily = trigger({
      expression: "0 9 * * *",
      timezone: "America/New_York",
    });
    expect(nextRunAfter(daily, at("00:00:00"))).toEqual(at("14:00:00"));
  });

  it("returns null for an invalid expression", () => {
    expect(
      nextRunAfter(trigger({ expression: "nope" }), at("00:00:00")),
    ).toBeNull();
  });
});

describe("planDueRuns", () => {
  it("fires an on-time run once", () => {
    const plan = planDueRuns(trigger(), at("12:00:00"), at("12:00:03"), WINDOW);
    expect(times(plan.fires)).toEqual(["12:00:00"]);
    expect(plan.nextRunAt).toEqual(at("12:01:00"));
  });

  it("catches up missed runs inside the window and drops older ones", () => {
    const plan = planDueRuns(trigger(), at("10:00:00"), at("12:00:00"), WINDOW);
    expect(times(plan.fires)).toEqual([
      "11:55:00",
      "11:56:00",
      "11:57:00",
      "11:58:00",
      "11:59:00",
      "12:00:00",
    ]);
  });

  it("starts only the latest missed run when skipping overlaps", () => {
    const plan = planDueRuns(
      trigger({ overlapPolicy: "skip" }),
      at("11:57:00"),
      at("12:00:03"),
      WINDOW,
    );
    expect(times(plan.fires)).toEqual(["12:00:00"]);
  });

  it("drops a run that is too old and moves to the next one", () => {
    const daily = trigger({ expression: "0 9 * * *" });
    const plan = planDueRuns(daily, at("09:00:00"), at("09:06:00"), WINDOW);
    expect(plan.fires).toEqual([]);
    expect(plan.nextRunAt).toEqual(new Date("2026-01-06T09:00:00Z"));
  });

  it("runs an expression with seconds once a minute", () => {
    const plan = planDueRuns(
      trigger({ expression: "*/10 * * * * *" }),
      at("12:00:00"),
      at("12:01:05"),
      WINDOW,
    );
    expect(times(plan.fires)).toEqual(["12:00:00", "12:01:00"]);
  });
});
