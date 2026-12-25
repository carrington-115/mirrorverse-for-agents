import type { WorkflowDocument } from "@mirrorverse/types";
import { Cron } from "croner";

const MINUTE_MS = 60_000;

/**
 * What to do when a run is due while the previous one is still going:
 * `skip` drops it, `queue` starts it once there is room.
 */
export type OverlapPolicy = "skip" | "queue";

export interface CronTrigger {
  readonly nodeId: string;
  readonly expression: string;
  readonly timezone: string;
  readonly overlapPolicy: OverlapPolicy;
}

export function readCronTrigger(
  document: WorkflowDocument,
): CronTrigger | null {
  const node = document.nodes.find((n) => n.type === "trigger.cron");
  const { expression, timezone, overlapPolicy } = node?.params ?? {};
  if (!node || typeof expression !== "string" || !expression) return null;
  return {
    nodeId: node.id,
    expression,
    timezone: typeof timezone === "string" && timezone ? timezone : "UTC",
    overlapPolicy: overlapPolicy === "queue" ? "queue" : "skip",
  };
}

/** The first time after `after`, or null when the expression is invalid. */
export function nextRunAfter(
  { expression, timezone }: CronTrigger,
  after: Date,
): Date | null {
  try {
    return new Cron(expression, { timezone, paused: true }).nextRun(after);
  } catch {
    return null;
  }
}

export interface DuePlan {
  /** Times to run for, oldest first. */
  readonly fires: readonly Date[];
  readonly nextRunAt: Date | null;
}

/**
 * Works out which runs to start now. Runs missed by more than `catchUpMs` are
 * dropped. `skip` starts only the latest, since the others would overlap it.
 */
export function planDueRuns(
  trigger: CronTrigger,
  nextRunAt: Date,
  now: Date,
  catchUpMs: number,
): DuePlan {
  const earliest = new Date(now.getTime() - catchUpMs);
  // Keyed by minute, so expressions with seconds still run once a minute.
  const fires = new Map<number, Date>();
  let next: Date | null =
    nextRunAt >= earliest
      ? nextRunAt
      : nextRunAfter(trigger, new Date(earliest.getTime() - 1));

  while (next && next <= now) {
    const minute = Math.floor(next.getTime() / MINUTE_MS);
    if (!fires.has(minute)) fires.set(minute, next);
    next = nextRunAfter(trigger, next);
  }

  const ordered = [...fires.values()];
  return {
    fires: trigger.overlapPolicy === "skip" ? ordered.slice(-1) : ordered,
    nextRunAt: next,
  };
}
