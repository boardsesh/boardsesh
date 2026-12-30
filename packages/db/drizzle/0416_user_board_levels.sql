CREATE TABLE "user_board_levels" (
	"user_id" text NOT NULL,
	"board_type" text NOT NULL,
	"layout_id" integer NOT NULL,
	"min_difficulty_id" integer NOT NULL,
	"max_difficulty_id" integer NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_board_levels_user_id_board_type_layout_id_pk" PRIMARY KEY("user_id","board_type","layout_id"),
	CONSTRAINT "user_board_levels_band_order" CHECK ("user_board_levels"."min_difficulty_id" <= "user_board_levels"."max_difficulty_id")
);
--> statement-breakpoint
ALTER TABLE "user_board_levels" ADD CONSTRAINT "user_board_levels_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;