ALTER TYPE "public"."notification_type" ADD VALUE 'climber_report_answered';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'beta_link_taken_off';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'beta_link_report_taken_off';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'beta_link_report_left_on';--> statement-breakpoint
CREATE TABLE "climber_reports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"climber_id" text NOT NULL,
	"reporter_id" text,
	"reason" text NOT NULL,
	"note" text,
	"seen_name" text,
	"seen_avatar_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"outcome" text,
	"admin_note" text,
	CONSTRAINT "climber_reports_not_self" CHECK ("climber_reports"."climber_id" <> "climber_reports"."reporter_id")
);
--> statement-breakpoint
CREATE TABLE "beta_link_removals" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"video_identity" text NOT NULL,
	"board_type" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"reason" text NOT NULL,
	"tick_uuid" text,
	"removed_by" text,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beta_link_reports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"board_type" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"video_identity" text NOT NULL,
	"link" text NOT NULL,
	"reporter_id" text,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"outcome" text
);
--> statement-breakpoint
ALTER TABLE "climber_reports" ADD CONSTRAINT "climber_reports_climber_id_users_id_fk" FOREIGN KEY ("climber_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climber_reports" ADD CONSTRAINT "climber_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climber_reports" ADD CONSTRAINT "climber_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_link_removals" ADD CONSTRAINT "beta_link_removals_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_link_reports" ADD CONSTRAINT "beta_link_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_link_reports" ADD CONSTRAINT "beta_link_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "climber_reports_waiting_idx" ON "climber_reports" USING btree ("climber_id","reporter_id") WHERE "climber_reports"."resolved_at" IS NULL AND "climber_reports"."reporter_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "climber_reports_climber_idx" ON "climber_reports" USING btree ("climber_id","created_at");--> statement-breakpoint
CREATE INDEX "climber_reports_reporter_idx" ON "climber_reports" USING btree ("reporter_id");--> statement-breakpoint
CREATE UNIQUE INDEX "beta_link_removals_video_idx" ON "beta_link_removals" USING btree ("video_identity","board_type","climb_uuid");--> statement-breakpoint
CREATE UNIQUE INDEX "beta_link_reports_reporter_idx" ON "beta_link_reports" USING btree ("reporter_id","video_identity","board_type","climb_uuid") WHERE "beta_link_reports"."reporter_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "beta_link_reports_video_idx" ON "beta_link_reports" USING btree ("video_identity","created_at");