ALTER TABLE "hosted_beta_videos" ADD COLUMN "posted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "trim_start_ms" integer;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "trim_end_ms" integer;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "muted" boolean;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "cover_at_ms" integer;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "generation" uuid;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "has_audio" boolean;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "hidden_reason" text;--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_climb_idx" ON "hosted_beta_videos" USING btree ("board_name","climb_uuid");--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_unsettled_idx" ON "hosted_beta_videos" USING btree ("posted_at") WHERE "hosted_beta_videos"."posted_at" IS NOT NULL AND "hosted_beta_videos"."generation" IS NULL AND "hosted_beta_videos"."failure_reason" IS NULL;