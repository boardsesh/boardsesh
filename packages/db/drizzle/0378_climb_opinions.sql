ALTER TABLE "board_climb_ratings" ADD COLUMN "difficulty" integer;--> statement-breakpoint
ALTER TABLE "board_climb_ratings" ADD COLUMN "rating_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "board_climb_ratings" ADD COLUMN "rating_origin" text;--> statement-breakpoint
ALTER TABLE "board_climb_ratings" ADD COLUMN "difficulty_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "board_climb_ratings" ADD COLUMN "difficulty_origin" text;--> statement-breakpoint
ALTER TABLE "board_climb_ratings" ADD COLUMN "difficulty_status" text;--> statement-breakpoint
ALTER TABLE "board_climb_ratings" ADD COLUMN "difficulty_board_id" bigint;