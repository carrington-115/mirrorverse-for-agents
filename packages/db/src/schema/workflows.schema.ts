import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type {
  DeployedAgent,
  WorkflowDocument,
  WorkflowKind,
  WorkflowStatus,
} from "@mirrorverse/types";
import { tenantPolicy } from "./rls";
import { workspaces } from "./tenancy.schema";

/**
 * Workflow root entity. Stable identity across versions; the canvas/document
 * lives on `workflow_versions`. `current_version_id` points at the latest
 * edited version; `deployed_version_id` pins the snapshot that triggers
 * (cron, webhook, Slack, manual runs) actually execute while active.
 */
export const workflows = pgTable(
  "workflows",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    kind: text("kind").$type<WorkflowKind>().notNull(),
    status: text("status").$type<WorkflowStatus>().notNull().default("draft"),
    respondsToSlackMentions: boolean("responds_to_slack_mentions").notNull().default(false),
    currentVersionId: text("current_version_id"),
    deployedVersionId: text("deployed_version_id"),
    deployedAt: timestamp("deployed_at", { withTimezone: true }),
    /** When the cron trigger fires next. Null without a valid cron trigger. */
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    /**
     * The version `next_run_at` was worked out from. The cron dispatcher
     * recalculates when it differs from `deployed_version_id`, so code that
     * deploys a version doesn't have to update the schedule itself.
     */
    scheduledVersionId: text("scheduled_version_id"),
    // A stored column rather than an index condition: Postgres can't estimate
    // how rare the condition is, and would scan the whole table.
    scheduleStale: boolean("schedule_stale").generatedAlwaysAs(
      sql`status = 'active' and kind = 'automation' and scheduled_version_id is distinct from deployed_version_id`,
    ),
    createdBy: text("created_by").notNull(),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("workflows_workspace_status_idx").on(t.workspaceId, t.status),
    index("workflows_workspace_kind_idx").on(t.workspaceId, t.kind),
    index("workflows_workspace_created_idx").on(t.workspaceId, t.createdAt),
    uniqueIndex("workflows_slack_agent_unique_idx")
      .on(t.respondsToSlackMentions)
      .where(sql`responds_to_slack_mentions = true`),
    // The cron dispatcher runs these two lookups every minute.
    index("workflows_cron_due_idx")
      .on(t.nextRunAt)
      .where(sql`status = 'active' and next_run_at is not null`),
    index("workflows_schedule_stale_idx")
      .on(t.id)
      .where(sql`schedule_stale`),
    tenantPolicy("workflows"),
  ],
);

/**
 * Immutable workflow snapshot. Every save creates a new row.
 * `document` is the canvas; `compiled_agent` is the flat artifact derived
 * from the canvas for chat/voice agent kinds (handed to Anthropic / Vapi).
 */
export const workflowVersions = pgTable(
  "workflow_versions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    workflowId: text("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    document: jsonb("document").$type<WorkflowDocument>().notNull(),
    compiledAgent: jsonb("compiled_agent").$type<DeployedAgent | null>(),
    createdBy: text("created_by").notNull(),
    generatedByChatId: text("generated_by_chat_id"),
    summary: text("summary"),
    checksum: text("checksum").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex("workflow_versions_workflow_version_idx").on(t.workflowId, t.versionNumber),
    index("workflow_versions_chat_idx").on(t.generatedByChatId),
    tenantPolicy("workflow_versions"),
  ],
);
