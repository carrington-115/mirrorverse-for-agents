ALTER TABLE "workflows" ADD COLUMN "next_run_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "scheduled_version_id" text;--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "schedule_stale" boolean GENERATED ALWAYS AS (status = 'active' and kind = 'automation' and scheduled_version_id is distinct from deployed_version_id) STORED;--> statement-breakpoint
CREATE INDEX "workflows_cron_due_idx" ON "workflows" USING btree ("next_run_at") WHERE status = 'active' and next_run_at is not null;--> statement-breakpoint
CREATE INDEX "workflows_schedule_stale_idx" ON "workflows" USING btree ("id") WHERE schedule_stale;