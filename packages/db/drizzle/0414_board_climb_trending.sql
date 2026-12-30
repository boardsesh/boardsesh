CREATE TABLE "board_climb_ascent_days" (
	"board_type" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"angle" integer NOT NULL,
	"day" date NOT NULL,
	"ascensionist_count" bigint NOT NULL,
	"gained" integer NOT NULL,
	CONSTRAINT "board_climb_ascent_days_pk" PRIMARY KEY("board_type","climb_uuid","angle","day")
);
--> statement-breakpoint
CREATE TABLE "board_climb_trending" (
	"board_type" text NOT NULL,
	"layout_id" integer NOT NULL,
	"window_days" integer NOT NULL,
	"climb_uuid" text NOT NULL,
	"climbers" integer NOT NULL,
	"expected" double precision NOT NULL,
	"source" text NOT NULL,
	"sends" integer NOT NULL,
	"days" integer NOT NULL,
	"top_angle" integer NOT NULL,
	"computed_at" timestamp NOT NULL,
	CONSTRAINT "board_climb_trending_pk" PRIMARY KEY("board_type","layout_id","window_days","climb_uuid")
);
--> statement-breakpoint
CREATE TABLE "board_climb_trending_runs" (
	"board_type" text PRIMARY KEY NOT NULL,
	"stats_updated_through" timestamp,
	"daily_since" date,
	"computed_at" timestamp
);
--> statement-breakpoint
CREATE INDEX "board_climb_ascent_days_board_day_idx" ON "board_climb_ascent_days" USING btree ("board_type","day");