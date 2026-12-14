// The board catalogue and grade history follow the controller tables in schemaSQL.
export const boardClimbSchema = `
  DROP TABLE IF EXISTS "board_climb_ratings" CASCADE;
  DROP TABLE IF EXISTS "board_climb_aliases" CASCADE;
  DROP TABLE IF EXISTS "board_kits" CASCADE;
  DROP TABLE IF EXISTS "board_climb_stats" CASCADE;
  DROP TABLE IF EXISTS "board_climbs" CASCADE;
  DROP TABLE IF EXISTS "board_difficulty_grades" CASCADE;

  CREATE TABLE IF NOT EXISTS "board_difficulty_grades" (
    "board_type" text NOT NULL,
    "difficulty" integer NOT NULL,
    "boulder_name" text,
    "route_name" text,
    "is_listed" boolean,
    PRIMARY KEY ("board_type", "difficulty")
  );

  CREATE TABLE IF NOT EXISTS "board_climbs" (
    "uuid" text PRIMARY KEY NOT NULL,
    "board_type" text NOT NULL,
    "layout_id" integer NOT NULL,
    "setter_id" integer,
    "setter_username" text,
    "name" text,
    "description" text DEFAULT '',
    "hsm" integer,
    "edge_left" integer,
    "edge_right" integer,
    "edge_bottom" integer,
    "edge_top" integer,
    "angle" integer,
    "frames_count" integer DEFAULT 1,
    "frames_pace" integer DEFAULT 0,
    "frames" text,
    "controller_route_uuid" text,
    "is_draft" boolean DEFAULT false,
    "is_listed" boolean,
    "is_hidden" boolean DEFAULT false NOT NULL,
    "hidden_at" timestamp,
    "created_at" text,
    "synced" boolean DEFAULT true NOT NULL,
    "sync_error" text,
    "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "required_set_ids" integer[],
    "compatible_size_ids" integer[],
    "published_at" text,
    "hold_fingerprint" text,
    "characteristics" text[],
    "source_metadata" jsonb,
    "missing_hold_count" integer,
    "retired_by_reset" boolean,
    "revision_number" integer DEFAULT 1 NOT NULL,
    "holds_revision_number" integer DEFAULT 1 NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "sync_seq" bigserial NOT NULL
  );

  CREATE INDEX IF NOT EXISTS "board_climbs_hold_fingerprint_idx" ON "board_climbs" ("board_type", "layout_id", "hold_fingerprint");
  -- Migration 0253: the climbs whose holds an edit has moved (#6023).
  CREATE INDEX IF NOT EXISTS "board_climbs_holds_moved_idx" ON "board_climbs" ("board_type", "uuid", "holds_revision_number") WHERE "holds_revision_number" > 1;
  CREATE UNIQUE INDEX IF NOT EXISTS "board_climbs_controller_route_uuid_idx" ON "board_climbs" ("board_type", "layout_id", "controller_route_uuid") WHERE "controller_route_uuid" IS NOT NULL;

  CREATE TABLE IF NOT EXISTS "board_climb_aliases" (
    "board_type" text NOT NULL,
    "alias_uuid" text NOT NULL,
    "canonical_uuid" text NOT NULL,
    "source" text NOT NULL,
    "first_seen_at" timestamp DEFAULT now() NOT NULL,
    "last_seen_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "board_climb_aliases_board_type_alias_uuid_pk" PRIMARY KEY("board_type","alias_uuid"),
    CONSTRAINT "board_climb_aliases_uuids_non_empty" CHECK ("board_climb_aliases"."alias_uuid" <> '' AND "board_climb_aliases"."canonical_uuid" <> ''),
    CONSTRAINT "board_climb_aliases_canonical_fk" FOREIGN KEY ("canonical_uuid") REFERENCES "board_climbs"("uuid") ON DELETE CASCADE ON UPDATE CASCADE
  );
  CREATE INDEX IF NOT EXISTS "board_climb_aliases_canonical_idx" ON "board_climb_aliases" ("board_type","canonical_uuid");

  CREATE TABLE IF NOT EXISTS "board_climb_stats" (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "angle" integer NOT NULL,
    "display_difficulty" double precision,
    "benchmark_difficulty" double precision,
    "ascensionist_count" bigint,
    "upstream_ascensionist_count" bigint,
    "boardsesh_ascensionist_count" bigint,
    "difficulty_average" double precision,
    "quality_average" double precision,
    "upstream_quality_average" double precision,
    "boardsesh_quality_sum" double precision,
    "boardsesh_quality_count" bigint,
    "quality_normalized" boolean DEFAULT false NOT NULL,
    "fa_username" text,
    "fa_at" timestamp,
    "upstream_synced_at" timestamp,
    "tick_graded_at" timestamp,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "sync_seq" bigserial NOT NULL,
    PRIMARY KEY ("board_type", "climb_uuid", "angle"),
    CONSTRAINT "board_climb_stats_quality_average_range" CHECK ("board_climb_stats"."quality_average" IS NULL OR ("board_climb_stats"."quality_average" >= 0 AND "board_climb_stats"."quality_average" <= 5)),
    CONSTRAINT "board_climb_stats_upstream_quality_average_range" CHECK ("board_climb_stats"."upstream_quality_average" IS NULL OR ("board_climb_stats"."upstream_quality_average" >= 0 AND "board_climb_stats"."upstream_quality_average" <= 5))
  );
  -- Same trap as the "gyms" column backfill further down: "board_climb_stats" is
  -- CREATE TABLE IF NOT EXISTS with no preceding DROP, and the per-worker test DBs
  -- persist between runs, so the two CHECKs above never land on a DB that was
  -- created before they existed. climb-stats-quality-range-check.test.ts asserts
  -- on them by name, so re-add them idempotently for pre-existing worker DBs.
  DO $$ BEGIN
    ALTER TABLE "board_climb_stats" ADD CONSTRAINT "board_climb_stats_quality_average_range" CHECK ("board_climb_stats"."quality_average" IS NULL OR ("board_climb_stats"."quality_average" >= 0 AND "board_climb_stats"."quality_average" <= 5));
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  DO $$ BEGIN
    ALTER TABLE "board_climb_stats" ADD CONSTRAINT "board_climb_stats_upstream_quality_average_range" CHECK ("board_climb_stats"."upstream_quality_average" IS NULL OR ("board_climb_stats"."upstream_quality_average" >= 0 AND "board_climb_stats"."upstream_quality_average" <= 5));
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  -- Same persist-between-runs trap as the CHECKs above: a column added to the
  -- CREATE TABLE block never lands on a worker DB that already exists. Backfill
  -- it here so tick_graded_at is present everywhere.
  ALTER TABLE "board_climb_stats" ADD COLUMN IF NOT EXISTS "tick_graded_at" timestamp;

  ALTER TABLE "board_climb_stats" ADD COLUMN IF NOT EXISTS "play_count" bigint DEFAULT 0 NOT NULL;
  DO $$ BEGIN
    ALTER TABLE "board_climb_stats" ADD CONSTRAINT "board_climb_stats_play_count_nonnegative" CHECK (play_count >= 0);
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  CREATE INDEX IF NOT EXISTS board_climb_stats_positive_play_count_idx ON board_climb_stats (board_type,climb_uuid,angle) WHERE play_count>0;

  CREATE TABLE IF NOT EXISTS "board_climb_grades" (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "angle" integer NOT NULL,
    "local_grade" double precision,
    "universal_grade" double precision,
    "grade_low" double precision,
    "grade_high" double precision,
    "confidence" text NOT NULL,
    "ascensionist_count" bigint DEFAULT 0 NOT NULL,
    "content_prior" double precision,
    "model_version" text NOT NULL,
    "coeff_version" text NOT NULL,
    "computed_at" timestamp DEFAULT now() NOT NULL,
    "sync_seq" bigserial NOT NULL,
    PRIMARY KEY ("board_type", "climb_uuid", "angle")
  );

  -- Per-user, per-(board, climb, angle) star rating pulled from the climber's
  -- own Kilter account. The tick resolvers LEFT JOIN this to fall back to the
  -- synced rating when a tick's own quality is null. Mirrors board_climb_ratings
  -- in packages/db/src/schema/boards/unified.ts.
  CREATE TABLE IF NOT EXISTS "board_climb_ratings" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "angle" integer NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "rating" integer,
    "difficulty_grade_id" integer,
    "comment" text DEFAULT '',
    "weight" double precision,
    "kilter_id" text,
    "aurora_id" text,
    -- Upstream-deleted marker (kilter-sync REMOVE soft-detach). Read paths
    -- exclude a stamped row from the effectiveQuality fallback.
    "kilter_detached_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "board_climb_ratings_rating_range" CHECK ("rating" IS NULL OR ("rating" >= 1 AND "rating" <= 5))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "board_climb_ratings_user_climb_angle_idx" ON "board_climb_ratings" ("board_type", "climb_uuid", "angle", "user_id");
  -- The two surrogate uniques are PARTIAL (NOT NULL only) so a Boardsesh-originated
  -- rating can sit unsynced without colliding with every other unsynced row. They are
  -- GLOBAL, not user-scoped: one climb_rating_uuid lives on at most one row table-wide.
  -- kilter-sync's ratings upsert can only name ONE conflict target, so it has to make
  -- these unreachable before the statement runs (see applyClimbRatings). Leaving them
  -- out of this test schema is what let a duplicate-key regression reach production and
  -- wedge the kilter user sync for 30+ days.
  CREATE UNIQUE INDEX IF NOT EXISTS "board_climb_ratings_kilter_id_unique" ON "board_climb_ratings" ("kilter_id") WHERE "kilter_id" IS NOT NULL;
  -- aurora_id has the same structural hazard as kilter_id, but no writer today:
  -- board_climb_ratings is written ONLY by kilter-sync's applyClimbRatings, and
  -- nothing anywhere sets aurora_id. The column and index exist so an Aurora
  -- rating can be adopted later. Whoever adds that writer needs the same
  -- reconcile-before-upsert treatment kilter_id got — a single-target
  -- ON CONFLICT on the natural key does NOT cover this index.
  CREATE UNIQUE INDEX IF NOT EXISTS "board_climb_ratings_aurora_id_unique" ON "board_climb_ratings" ("aurora_id") WHERE "aurora_id" IS NOT NULL;

  -- Mirrors packages/db schema/boards/unified.ts boardClimbStatsHistory. The
  -- weekly full-table snapshot (snapshotClimbStatsHistoryIfDue) appends the
  -- current state of every climb with ascents; the grade backtest reads the
  -- series back. No FK to board_climb_stats — history rows outlive their source.
  DROP TABLE IF EXISTS "board_climb_stats_history" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_climb_stats_history" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "angle" integer NOT NULL,
    "display_difficulty" double precision,
    "benchmark_difficulty" double precision,
    "ascensionist_count" bigint,
    "difficulty_average" double precision,
    "quality_average" double precision,
    "fa_username" text,
    "fa_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "board_climb_stats_history_lookup_idx" ON "board_climb_stats_history" ("board_type", "climb_uuid", "angle");`;
