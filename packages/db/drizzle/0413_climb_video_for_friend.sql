ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_for_you';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_approved';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'climb_video_not_approved';--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "awaiting_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "for_user_id" text;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD COLUMN "filmed_by_id" text;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD CONSTRAINT "hosted_beta_videos_for_user_id_users_id_fk" FOREIGN KEY ("for_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD CONSTRAINT "hosted_beta_videos_filmed_by_id_users_id_fk" FOREIGN KEY ("filmed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_awaiting_idx" ON "hosted_beta_videos" USING btree ("awaiting_since") WHERE "hosted_beta_videos"."awaiting_since" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_for_user_idx" ON "hosted_beta_videos" USING btree ("for_user_id") WHERE "hosted_beta_videos"."for_user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_filmed_by_idx" ON "hosted_beta_videos" USING btree ("filmed_by_id") WHERE "hosted_beta_videos"."filmed_by_id" IS NOT NULL;