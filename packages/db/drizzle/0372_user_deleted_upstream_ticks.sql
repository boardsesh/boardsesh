CREATE TYPE "public"."upstream_tick_source" AS ENUM('aurora', 'kilter');--> statement-breakpoint
CREATE TABLE "user_deleted_upstream_ticks" (
	"user_id" text NOT NULL,
	"board_type" text NOT NULL,
	"upstream_source" "upstream_tick_source" NOT NULL,
	"upstream_id" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_deleted_upstream_ticks_pk" PRIMARY KEY("user_id","board_type","upstream_source","upstream_id")
);
--> statement-breakpoint
ALTER TABLE "boardsesh_ticks" ADD COLUMN "kilter_detached_id" text;--> statement-breakpoint
ALTER TABLE "user_deleted_upstream_ticks" ADD CONSTRAINT "user_deleted_upstream_ticks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;