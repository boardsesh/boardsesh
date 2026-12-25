CREATE TABLE "user_climb_later" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"board_type" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"angle" integer,
	"is_mirror" boolean DEFAULT false NOT NULL,
	"saved_at" timestamp (3) DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_climb_later" ADD CONSTRAINT "user_climb_later_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "user_climb_later_user_climb_unique" ON "user_climb_later" USING btree ("user_id","board_type","climb_uuid");--> statement-breakpoint
CREATE INDEX "user_climb_later_climb_idx" ON "user_climb_later" USING btree ("board_type","climb_uuid");--> statement-breakpoint
CREATE INDEX "user_climb_later_sync_cursor_idx" ON "user_climb_later" USING btree ("user_id","updated_at","id");
--> statement-breakpoint
-- Offline sync triggers, as every pulled user table has (0144). A saved-again
-- climb moves the phones' `(updated_at, id)` cursor; a removed one leaves a
-- tombstone scoped to its owner. record_id is the phone's primary key,
-- `board_type:climb_uuid`, which the pull splits back into columns.
CREATE TRIGGER trg_user_climb_later_set_updated_at BEFORE UPDATE ON "user_climb_later"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION log_deletion_user_climb_later() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO sync_deletions (table_name, record_id, user_id)
  VALUES (TG_TABLE_NAME, OLD.board_type || ':' || OLD.climb_uuid, OLD.user_id);
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Pin search_path like every other trigger function in this schema (0210, 0285):
-- an unpinned one cannot resolve `sync_deletions` while pg_restore holds
-- search_path at '', which aborts a --data-only restore (#4699).
ALTER FUNCTION log_deletion_user_climb_later() SET search_path = public, pg_catalog;
--> statement-breakpoint
CREATE TRIGGER trg_user_climb_later_delete AFTER DELETE ON "user_climb_later"
  FOR EACH ROW EXECUTE FUNCTION log_deletion_user_climb_later();
