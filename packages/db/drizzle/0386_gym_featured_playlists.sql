CREATE TABLE "gym_featured_playlists" (
	"gym_id" bigint NOT NULL,
	"board_id" bigint NOT NULL,
	"playlist_id" bigint NOT NULL,
	"position" smallint NOT NULL,
	"added_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gym_featured_playlists_gym_id_board_id_playlist_id_pk" PRIMARY KEY("gym_id","board_id","playlist_id")
);
--> statement-breakpoint
ALTER TABLE "gym_featured_playlists" ADD CONSTRAINT "gym_featured_playlists_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_featured_playlists" ADD CONSTRAINT "gym_featured_playlists_board_id_user_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."user_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_featured_playlists" ADD CONSTRAINT "gym_featured_playlists_playlist_id_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_featured_playlists" ADD CONSTRAINT "gym_featured_playlists_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gym_featured_playlists_gym_position_idx" ON "gym_featured_playlists" USING btree ("gym_id","position");--> statement-breakpoint
CREATE INDEX "gym_featured_playlists_playlist_idx" ON "gym_featured_playlists" USING btree ("playlist_id");--> statement-breakpoint
CREATE INDEX "gym_featured_playlists_board_idx" ON "gym_featured_playlists" USING btree ("board_id");--> statement-breakpoint
ALTER TABLE "boardsesh_ticks" DROP COLUMN "opinion_managed";