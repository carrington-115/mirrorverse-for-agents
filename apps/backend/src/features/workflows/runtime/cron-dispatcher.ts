import type { InngestFunction } from "inngest";
import type { Database } from "@mirrorverse/db";
import { env } from "@mirrorverse/env/backend";

import { inngest } from "../../inngest/client";
import { workflowExecuteEvent } from "../../inngest/events";
import { checkRunLimit } from "../../billing/run-limits";

import {
  advanceSchedule,
  findBusyWorkflows,
  findDueCronWorkflows,
  scheduleNewVersions,
} from "./cron-repo";
import { planDueRuns } from "./cron-schedule";

export interface CronDispatchResult {
  readonly dispatched: number;
  readonly overLimit: number;
  readonly overlapping: number;
}

/**
 * Starts every scheduled run that is due. Safe to repeat: events are sent
 * before the schedule moves on, so a failure in between sends them again, and
 * their ids let Inngest drop the duplicates.
 */
export async function dispatchDueCronWorkflows(
  db: Database,
  now: Date,
): Promise<CronDispatchResult> {
  const catchUpMs = env.CRON_CATCH_UP_MINUTES * 60_000;
  await scheduleNewVersions(db, now, catchUpMs);
  const due = await findDueCronWorkflows(db, now);
  if (due.length === 0) return { dispatched: 0, overLimit: 0, overlapping: 0 };

  // One run-limit check per workspace, not per workflow.
  const allowed = new Map<string, boolean>();
  for (const workspaceId of new Set(due.map((w) => w.workspaceId))) {
    const runLimit = await checkRunLimit(db, workspaceId);
    allowed.set(workspaceId, runLimit.ok);
    if (!runLimit.ok) {
      console.warn(
        `[cron-dispatch] skipped workspace=${workspaceId}: ${runLimit.message}`,
      );
    }
  }
  const busy = await findBusyWorkflows(
    db,
    due
      .filter((w) => w.trigger?.overlapPolicy === "skip")
      .map((w) => w.workflowId),
    now,
  );

  let overLimit = 0;
  let overlapping = 0;
  const planned = due.map((workflow) => {
    const { trigger, workflowId, versionId, workspaceId } = workflow;
    if (!trigger) return { workflow, nextRunAt: null, events: [] };

    const plan = planDueRuns(trigger, workflow.nextRunAt, now, catchUpMs);
    let { fires } = plan;
    if (!allowed.get(workspaceId)) {
      overLimit += fires.length;
      fires = [];
    } else if (busy.has(workflowId)) {
      overlapping += fires.length;
      fires = [];
    }
    const events = fires.map((scheduledFor) => ({
      ...workflowExecuteEvent.create({
        workspaceId,
        workflowId,
        workflowVersionId: versionId,
        triggerNodeId: trigger.nodeId,
        triggerKind: "trigger.cron",
        triggerPayload: {
          scheduledAt: scheduledFor.toISOString(),
          expression: trigger.expression,
        },
        initiatedBy: "trigger.cron",
      }),
      id: `cron:${workflowId}:${Math.floor(scheduledFor.getTime() / 60_000)}`,
    }));
    return { workflow, nextRunAt: plan.nextRunAt, events };
  });

  const events = planned.flatMap((p) => p.events);
  if (events.length > 0) await inngest.send(events);
  for (const { workflow, nextRunAt } of planned) {
    await advanceSchedule(db, workflow, nextRunAt);
  }
  return { dispatched: events.length, overLimit, overlapping };
}

/**
 * Runs every minute and sends a `workflow/execute` event for each due run.
 *
 * Design: uses a single fat-dispatcher (one Inngest function, DB poll) rather
 * than dynamically registering one `createFunction` per workflow. Reasons:
 * 1. Inngest caps registered functions per app; the set of cron workflows is
 *    unbounded at runtime.
 * 2. Dynamic `createFunction` calls require a server redeploy to take effect.
 * 3. The DB-poll approach handles any cron schedule without Inngest API calls
 *    on workflow activation.
 */
export function makeCronDispatcherFunction(db: Database): InngestFunction.Any {
  return inngest.createFunction(
    {
      id: "workflow.cron-dispatch",
      name: "Workflow Cron Dispatcher",
      triggers: [{ cron: "* * * * *" }],
      retries: 3,
    },
    async ({ step }) =>
      step.run("fan-out-cron-workflows", () =>
        dispatchDueCronWorkflows(db, new Date()),
      ),
  );
}
