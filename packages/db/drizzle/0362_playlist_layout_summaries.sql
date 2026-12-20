CREATE TABLE "playlist_layout_summaries" (
	"playlist_id" bigint PRIMARY KEY NOT NULL,
	"board_type" text NOT NULL,
	"layout_id" integer NOT NULL,
	"layout_climb_count" integer NOT NULL,
	"catalog_climb_count" integer NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "playlist_layout_summaries" ADD CONSTRAINT "playlist_layout_summaries_playlist_id_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."playlists"("id") ON DELETE cascade ON UPDATE no action;