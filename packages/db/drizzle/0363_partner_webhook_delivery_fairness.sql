CREATE TABLE "partner_webhook_endpoint_state" (
	"client_id" text PRIMARY KEY NOT NULL,
	"lease_until" timestamp with time zone,
	"lease_token" uuid,
	"budget_ms" integer DEFAULT 60000 NOT NULL,
	"budget_at" timestamp with time zone DEFAULT now() NOT NULL,
	"strikes" integer DEFAULT 0 NOT NULL,
	"strikes_counted_at" timestamp with time zone,
	"pause_level" integer DEFAULT 0 NOT NULL,
	"paused_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "job_id" uuid;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "event_occurred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "last_elapsed_ms" integer;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "deferrals" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "partner_webhook_endpoint_state" ADD CONSTRAINT "partner_webhook_endpoint_state_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_deliveries_open_client_idx" ON "webhook_deliveries" USING btree ("client_id") WHERE "webhook_deliveries"."status" in ('pending', 'retrying');