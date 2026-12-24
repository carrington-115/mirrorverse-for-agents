import {
  and,
  eq,
  gte,
  lt,
  ne,
  schema,
  sql,
  type Database,
} from "@mirrorverse/db";
import type { RunError } from "@mirrorverse/types";

import { checkCreditQuota, QuotaExceededError } from "./enforcement";

const { workflowRuns } = schema;

const QUOTA_EXCEEDED_MESSAGE =
  "This run was not started because the workspace has used all of its credits. Upgrade your plan, or wait for your credits to reset.";

/**
 * Credit check for runs that nobody is waiting on (workflow and Slack runs).
 * Returns the error to record on the run, or null when it may start. If the
 * check itself fails the run is allowed, matching chat.
 */
export async function checkRunQuota(
  db: Database,
  workspaceId: string,
): Promise<RunError | null> {
  try {
    await checkCreditQuota(db, workspaceId);
    return null;
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      console.warn(
        `[run-quota] blocked run workspaceId=${workspaceId} used=${err.used} limit=${err.limit}`,
      );
      return {
        nodeId: null,
        kind: "quota_exceeded",
        message: QUOTA_EXCEEDED_MESSAGE,
        stack: null,
        retriable: false,
      };
    }
    console.warn(
      "[run-quota] credit quota check failed, proceeding:",
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/**
 * Whether an earlier run in the workspace was already blocked this UTC day, so
 * a frequent cron emails the owner once a day rather than on every blocked run.
 * Slack runs are ignored because they never send an email.
 */
export async function wasQuotaFailureNotifiedToday(
  db: Database,
  workspaceId: string,
  runStartedAt: Date,
): Promise<boolean> {
  const dayStart = new Date(runStartedAt);
  dayStart.setUTCHours(0, 0, 0, 0);

  const [previous] = await db
    .select({ id: workflowRuns.id })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.workspaceId, workspaceId),
        ne(workflowRuns.triggerKind, "trigger.slack"),
        gte(workflowRuns.startedAt, dayStart),
        lt(workflowRuns.startedAt, runStartedAt),
        sql`${workflowRuns.error}->>'kind' = 'quota_exceeded'`,
      ),
    )
    .limit(1);
  return previous !== undefined;
}
