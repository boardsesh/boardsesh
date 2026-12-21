-- Bound waits for the users foreign key and the new boardsesh_ticks column together.
DO $deleted_upstream_ticks_locks$
DECLARE
  attempts integer := 0;
BEGIN
  LOOP
    attempts := attempts + 1;
    BEGIN
      SET LOCAL lock_timeout = '1s';
      LOCK TABLE "users" IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE "boardsesh_ticks" IN ACCESS EXCLUSIVE MODE;
      SET LOCAL lock_timeout = '0';
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF attempts >= 60 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $deleted_upstream_ticks_locks$;
--> statement-breakpoint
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