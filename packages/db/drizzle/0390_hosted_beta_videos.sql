CREATE TABLE "hosted_beta_videos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text,
	"board_name" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"angle" integer NOT NULL,
	"is_mirror" boolean NOT NULL,
	"bytes" integer NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleanup_after" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "hosted_beta_videos" ADD CONSTRAINT "hosted_beta_videos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_owner_idx" ON "hosted_beta_videos" USING btree ("user_id","board_name","climb_uuid");--> statement-breakpoint
CREATE INDEX "hosted_beta_videos_cleanup_idx" ON "hosted_beta_videos" USING btree ("cleanup_after");