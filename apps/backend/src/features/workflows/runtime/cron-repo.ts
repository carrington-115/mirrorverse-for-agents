import {
  and,
  asc,
  eq,
  gte,
  inArray,
  schema,
  sql,
  type Database,
} from "@mirrorverse/db";

import {
  nextRunAfter,
  readCronTrigger,
  type CronTrigger,
} from "./cron-schedule";

const { workflows, workflowVersions, workflowRuns } = schema;

// Rows handled per minute. The rest wait for the next minute, oldest first.
const BATCH_SIZE = 1000;
// A run whose worker died can stay "running" forever. Stop counting it as an
// overlap after this long, or it would block the schedule for good.
const STALE_RUN_MS = 24 * 60 * 60_000;

/**
 * Works out the next run for workflows activated or redeployed since the last
 * call. Looks only at those, so the cost does not grow with the number of
 * workflows.
 */
export async function scheduleNewVersions(
  db: Database,
  now: Date,
  catchUpMs: number,
): Promise<number> {
  const rows = await db
    .select({
      workflowId: workflows.id,
      versionId: workflowVersions.id,
      changedAt: workflows.updatedAt,
      document: workflowVersions.document,
    })
    .from(workflows)
    .innerJoin(
      workflowVersions,
      eq(workflowVersions.id, workflows.deployedVersionId),
    )
    .where(sql`${workflows.scheduleStale}`)
    .limit(BATCH_SIZE);

  for (const row of rows) {
    const trigger = readCronTrigger(row.document);
    // Count from the change itself, so a run due between it and now is kept.
    const recent = now.getTime() - row.changedAt.getTime() <= catchUpMs;
    const nextRunAt = trigger
      ? nextRunAfter(trigger, recent ? row.changedAt : now)
      : null;
    if (trigger && !nextRunAt) {
      console.warn(
        `[cron-dispatch] workflow=${row.workflowId} has no upcoming run for "${trigger.expression}" (${trigger.timezone})`,
      );
    }
    await db
      .update(workflows)
      .set({
        nextRunAt,
        scheduledVersionId: row.versionId,
        // Not a change by the user, so keep their date.
        updatedAt: sql`${workflows.updatedAt}`,
      })
      .where(
        and(
          eq(workflows.id, row.workflowId),
          eq(workflows.deployedVersionId, row.versionId),
        ),
      );
  }
  return rows.length;
}

export interface DueCronWorkflow {
  readonly workspaceId: string;
  readonly workflowId: string;
  readonly versionId: string;
  readonly nextRunAt: Date;
  readonly trigger: CronTrigger | null;
}

/** Active workflows whose next run is due, oldest first. */
export async function findDueCronWorkflows(
  db: Database,
  now: Date,
): Promise<DueCronWorkflow[]> {
  const rows = await db
    .select({
      workspaceId: workflows.workspaceId,
      workflowId: workflows.id,
      versionId: workflowVersions.id,
      nextRunAt: workflows.nextRunAt,
      document: workflowVersions.document,
    })
    .from(workflows)
    .innerJoin(
      workflowVersions,
      // Skips a version that has not been scheduled yet.
      and(
        eq(workflowVersions.id, workflows.deployedVersionId),
        eq(workflowVersions.id, workflows.scheduledVersionId),
      ),
    )
    .where(
      sql`${workflows.status} = 'active' and ${workflows.nextRunAt} <= ${now.toISOString()}::timestamptz`,
    )
    .orderBy(asc(workflows.nextRunAt))
    .limit(BATCH_SIZE);

  return rows.flatMap(({ document, nextRunAt, ...row }) =>
    nextRunAt
      ? [{ ...row, nextRunAt, trigger: readCronTrigger(document) }]
      : [],
  );
}

/**
 * Which of these workflows have a run in progress. Runs waiting for a person
 * don't count, because a review can stay open for days.
 */
export async function findBusyWorkflows(
  db: Database,
  workflowIds: readonly string[],
  now: Date,
): Promise<Set<string>> {
  if (workflowIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ workflowId: workflowRuns.workflowId })
    .from(workflowRuns)
    .where(
      and(
        inArray(workflowRuns.workflowId, [...workflowIds]),
        inArray(workflowRuns.status, ["queued", "running"]),
        gte(workflowRuns.startedAt, new Date(now.getTime() - STALE_RUN_MS)),
      ),
    );
  return new Set(rows.map((r) => r.workflowId));
}

/** Moves a workflow on to its next run, unless it was rescheduled meanwhile. */
export async function advanceSchedule(
  db: Database,
  due: DueCronWorkflow,
  nextRunAt: Date | null,
): Promise<void> {
  await db
    .update(workflows)
    .set({ nextRunAt, updatedAt: sql`${workflows.updatedAt}` })
    .where(
      and(
        eq(workflows.id, due.workflowId),
        eq(workflows.scheduledVersionId, due.versionId),
      ),
    );
}
