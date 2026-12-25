CREATE TABLE "climb_video_watch_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"keeps_history" boolean NOT NULL,
	"since" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "climb_video_watches" (
	"user_id" text NOT NULL,
	"video_id" uuid NOT NULL,
	"first_watched_at" timestamp with time zone NOT NULL,
	"last_watched_at" timestamp with time zone NOT NULL,
	"furthest_ms" integer,
	"watched_ms" integer,
	"replays" integer,
	"slowed_down" boolean,
	"opened_climb" boolean,
	"put_on_board" boolean,
	CONSTRAINT "climb_video_watches_user_id_video_id_pk" PRIMARY KEY("user_id","video_id"),
	CONSTRAINT "climb_video_watches_detail_check" CHECK (num_nonnulls("climb_video_watches"."furthest_ms", "climb_video_watches"."watched_ms", "climb_video_watches"."replays", "climb_video_watches"."slowed_down", "climb_video_watches"."opened_climb", "climb_video_watches"."put_on_board") IN (0, 6))
);
--> statement-breakpoint
ALTER TABLE "climb_video_watch_settings" ADD CONSTRAINT "climb_video_watch_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_watches" ADD CONSTRAINT "climb_video_watches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climb_video_watches" ADD CONSTRAINT "climb_video_watches_video_id_hosted_beta_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."hosted_beta_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "climb_video_watches_video_idx" ON "climb_video_watches" USING btree ("video_id");