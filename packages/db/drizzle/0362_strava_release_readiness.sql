ALTER TABLE "integration_credentials" ALTER COLUMN "auto_sync_enabled" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "integration_credentials" ADD COLUMN "auto_sync_enabled_at" timestamp;--> statement-breakpoint
ALTER TABLE "integration_credentials" ADD COLUMN "connection_generation" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "updated_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "credential_id" bigint;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "connection_generation" uuid;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "external_account_id" text;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "trigger" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "job_run_id" uuid;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "attempt_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_exports" ADD COLUMN "dispatched_at" timestamp;