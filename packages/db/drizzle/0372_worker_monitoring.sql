CREATE TABLE "background_job_schedule_manifest" (
	"id" text PRIMARY KEY NOT NULL,
	"schedules" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "provider_sync_controls" ADD COLUMN "last_routine_outcome" text;--> statement-breakpoint
ALTER TABLE "provider_sync_controls" ADD COLUMN "last_routine_outcome_at" timestamp with time zone;