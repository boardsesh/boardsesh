ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_hidden';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_taken_down';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_stays_down';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_restored';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_report_resolved';--> statement-breakpoint
CREATE TABLE "climb_video_notices" (
	"notification_uuid" text PRIMARY KEY NOT NULL,
	"video_id" uuid NOT NULL,
	"board_name" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"removed_reason" text,
	"report_outcome" text
);
--> statement-breakpoint
CREATE TABLE "climb_video_posting_stops" (
	"user_id" text PRIMARY KEY NOT NULL,
	"stopped_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_by" text
);
--> statement-breakpoint
CREATE TABLE "climb_video_reports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"video_id" uuid NOT NULL,
	"reporter_id" text,
	"reason" text NOT NULL,
	"note" text,
	"hid_video" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"outcome" text
);
--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "taken_down_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "appealed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "appeal_note" text;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "appeal_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "review_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "review_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "worker_hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "climb_video_notices" ADD CONSTRAINT "climb_video_notices_notification_uuid_notifications_uuid_fk" FOREIGN KEY ("notification_uuid") REFERENCES "public"."notifications"("uuid") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_posting_stops" ADD CONSTRAINT "climb_video_posting_stops_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_posting_stops" ADD CONSTRAINT "climb_video_posting_stops_stopped_by_users_id_fk" FOREIGN KEY ("stopped_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_reports" ADD CONSTRAINT "climb_video_reports_video_id_hosted_beta_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."hosted_beta_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_reports" ADD CONSTRAINT "climb_video_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_reports" ADD CONSTRAINT "climb_video_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "climb_video_reports_video_reporter_idx" ON "climb_video_reports" USING btree ("video_id","reporter_id") WHERE "climb_video_reports"."reporter_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "climb_video_reports_video_idx" ON "climb_video_reports" USING btree ("video_id","created_at");--> statement-breakpoint
CREATE INDEX "climb_video_reports_reporter_idx" ON "climb_video_reports" USING btree ("reporter_id");--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_review_idx" ON "hosted_beta_videos" USING btree ("review_since","id") WHERE "hosted_beta_videos"."review_since" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_untold_idx" ON "hosted_beta_videos" USING btree ("id") WHERE ("hosted_beta_videos"."hidden_at" IS NOT NULL AND NOT "hosted_beta_videos"."worker_hidden") OR ("hosted_beta_videos"."hidden_at" IS NULL AND "hosted_beta_videos"."worker_hidden");--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_taken_down_idx" ON "hosted_beta_videos" USING btree ("taken_down_at") WHERE "hosted_beta_videos"."taken_down_at" IS NOT NULL;