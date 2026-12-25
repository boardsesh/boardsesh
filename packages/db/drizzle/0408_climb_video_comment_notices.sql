ALTER TYPE "public"."notification_type" ADD VALUE 'comment_on_climb_video';--> statement-breakpoint
CREATE TABLE "climb_video_comment_pushes" (
	"recipient_id" text NOT NULL,
	"notification_id" bigint NOT NULL,
	"video_id" uuid NOT NULL,
	"pushed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "climb_video_comment_pushes_recipient_id_notification_id_pk" PRIMARY KEY("recipient_id","notification_id")
);
--> statement-breakpoint
CREATE TABLE "climb_video_notification_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"likes" boolean DEFAULT true NOT NULL,
	"comments" boolean DEFAULT true NOT NULL,
	"comment_pushes" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "climb_video_comment_pushes" ADD CONSTRAINT "climb_video_comment_pushes_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_notification_settings" ADD CONSTRAINT "climb_video_notification_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;