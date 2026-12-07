-- New-benchmarks ledger (docs/data/new-benchmarks.md): board_benchmark_marks is
-- a new, empty table, so its own index builds instantly.
--
-- board_climb_stats_real_benchmark_idx is on board_climb_stats, which is large
-- and write-hot in production. Drizzle's migrator wraps migrations in a
-- transaction, so CREATE INDEX CONCURRENTLY is not valid here (same constraint
-- as 0121_add_quality_search_covering_index and 0240_yielding_hellion). Build
-- it concurrently out of band in production first, with the identical name,
-- columns and predicate (runbook: docs/data/new-benchmarks.md, "Production
-- rollout"). It still builds the index on a fresh dev, test or CI database.
--
-- Unlike 0121 and 0240, the statement sits behind a to_regclass() check:
-- CREATE INDEX IF NOT EXISTS takes its SHARE lock on the table BEFORE it looks
-- the name up, so even the no-op would wait behind a long stats write and then
-- hold every later stats write until the migration transaction commits. When
-- the index is missing, lock_timeout makes the deploy fail in 5 s instead of
-- queueing writes behind it; the fix is the out-of-band build, then redeploy.
-- Full pattern: docs/operations/db-migrations.md, "Indexes on a large, write-hot table".
CREATE TABLE "board_benchmark_marks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"board_type" text NOT NULL,
	"climb_uuid" text NOT NULL,
	"angle" integer,
	"kind" text NOT NULL,
	"first_marked_at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone,
	"is_baseline" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_benchmark_marks_mark_key" UNIQUE NULLS NOT DISTINCT("board_type","climb_uuid","angle","kind"),
	CONSTRAINT "board_benchmark_marks_kind_check" CHECK ("board_benchmark_marks"."kind" IN ('official', 'community', 'classic'))
);
--> statement-breakpoint
CREATE INDEX "board_benchmark_marks_new_idx" ON "board_benchmark_marks" USING btree ("board_type","kind","first_marked_at" DESC NULLS FIRST) WHERE "board_benchmark_marks"."is_baseline" = false AND "board_benchmark_marks"."cleared_at" IS NULL;--> statement-breakpoint
DO $real_benchmark_idx$
BEGIN
  IF to_regclass('board_climb_stats_real_benchmark_idx') IS NULL THEN
    SET LOCAL lock_timeout = '5s';
    CREATE INDEX IF NOT EXISTS "board_climb_stats_real_benchmark_idx" ON "board_climb_stats" USING btree ("board_type","climb_uuid","angle") WHERE "board_climb_stats"."benchmark_difficulty" IS NOT NULL AND "board_climb_stats"."benchmark_difficulty" > 0 AND "board_climb_stats"."benchmark_difficulty" <> 'NaN'::double precision;
    SET LOCAL lock_timeout = '0';
  END IF;
END $real_benchmark_idx$;