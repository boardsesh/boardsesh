CREATE TYPE "public"."comp_category_format" AS ENUM('ladder_knockout');--> statement-breakpoint
CREATE TYPE "public"."comp_category_status" AS ENUM('draft', 'ready', 'live', 'paused', 'finished', 'published');--> statement-breakpoint
CREATE TYPE "public"."comp_entrant_status" AS ENUM('registered', 'checked_in', 'no_show', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."comp_rung_state" AS ENUM('pending', 'live', 'done', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."comp_score_event_kind" AS ENUM('top', 'fall', 'withdraw', 'void', 'rung_swapped', 'rung_skipped');--> statement-breakpoint
CREATE TYPE "public"."comp_staff_role" AS ENUM('host', 'judge');--> statement-breakpoint
CREATE TYPE "public"."comp_status" AS ENUM('draft', 'scheduled', 'live', 'finished', 'cancelled');--> statement-breakpoint
CREATE TABLE "comp_categories" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"uuid" text NOT NULL,
	"comp_id" bigint NOT NULL,
	"name" text NOT NULL,
	"angle" integer NOT NULL,
	"lives" smallint DEFAULT 3 NOT NULL,
	"format" "comp_category_format" DEFAULT 'ladder_knockout' NOT NULL,
	"status" "comp_category_status" DEFAULT 'draft' NOT NULL,
	"position" integer NOT NULL,
	"planned_start_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"last_event_seq" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comp_categories_uuid_unique" UNIQUE("uuid"),
	CONSTRAINT "comp_categories_lives_check" CHECK ("comp_categories"."lives" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE "comp_divisions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"uuid" text NOT NULL,
	"category_id" bigint NOT NULL,
	"name" text NOT NULL,
	"start_rung_position" integer DEFAULT 1 NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comp_divisions_uuid_unique" UNIQUE("uuid"),
	CONSTRAINT "comp_divisions_start_rung_check" CHECK ("comp_divisions"."start_rung_position" >= 1)
);
--> statement-breakpoint
CREATE TABLE "comp_entrants" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"uuid" text NOT NULL,
	"category_id" bigint NOT NULL,
	"division_id" bigint NOT NULL,
	"screen_name" text NOT NULL,
	"user_id" text,
	"name_consent" boolean DEFAULT false NOT NULL,
	"running_order" integer NOT NULL,
	"status" "comp_entrant_status" DEFAULT 'registered' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comp_entrants_uuid_unique" UNIQUE("uuid"),
	CONSTRAINT "comp_entrants_screen_name_check" CHECK (char_length("comp_entrants"."screen_name") BETWEEN 1 AND 16)
);
--> statement-breakpoint
CREATE TABLE "comp_rungs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"uuid" text NOT NULL,
	"category_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"climb_uuid" text NOT NULL,
	"mirrored" boolean DEFAULT false NOT NULL,
	"grade_label" text,
	"spare_of_rung_id" bigint,
	"state" "comp_rung_state" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comp_rungs_uuid_unique" UNIQUE("uuid")
);
--> statement-breakpoint
CREATE TABLE "comp_score_events" (
	"id" text PRIMARY KEY NOT NULL,
	"category_id" bigint NOT NULL,
	"seq" integer NOT NULL,
	"kind" "comp_score_event_kind" NOT NULL,
	"entrant_id" bigint,
	"rung_id" bigint NOT NULL,
	"target_event_id" text,
	"recorded_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comp_score_events_void_target_check" CHECK (("comp_score_events"."kind" = 'void') = ("comp_score_events"."target_event_id" IS NOT NULL)),
	CONSTRAINT "comp_score_events_entrant_check" CHECK ("comp_score_events"."kind" NOT IN ('top', 'fall', 'withdraw') OR "comp_score_events"."entrant_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "comp_staff" (
	"comp_id" bigint NOT NULL,
	"user_id" text NOT NULL,
	"role" "comp_staff_role" NOT NULL,
	"invited_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comp_staff_comp_id_user_id_pk" PRIMARY KEY("comp_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "comps" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"uuid" text NOT NULL,
	"gym_id" bigint NOT NULL,
	"board_id" bigint NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"registration_url" text,
	"starts_at" timestamp with time zone,
	"status" "comp_status" DEFAULT 'draft' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comps_uuid_unique" UNIQUE("uuid")
);
--> statement-breakpoint
ALTER TABLE "comp_categories" ADD CONSTRAINT "comp_categories_comp_id_comps_id_fk" FOREIGN KEY ("comp_id") REFERENCES "public"."comps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_divisions" ADD CONSTRAINT "comp_divisions_category_id_comp_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."comp_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_entrants" ADD CONSTRAINT "comp_entrants_category_id_comp_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."comp_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_entrants" ADD CONSTRAINT "comp_entrants_division_id_comp_divisions_id_fk" FOREIGN KEY ("division_id") REFERENCES "public"."comp_divisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_entrants" ADD CONSTRAINT "comp_entrants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_rungs" ADD CONSTRAINT "comp_rungs_category_id_comp_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."comp_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_rungs" ADD CONSTRAINT "comp_rungs_spare_of_rung_id_comp_rungs_id_fk" FOREIGN KEY ("spare_of_rung_id") REFERENCES "public"."comp_rungs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_score_events" ADD CONSTRAINT "comp_score_events_category_id_comp_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."comp_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_score_events" ADD CONSTRAINT "comp_score_events_entrant_id_comp_entrants_id_fk" FOREIGN KEY ("entrant_id") REFERENCES "public"."comp_entrants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_score_events" ADD CONSTRAINT "comp_score_events_rung_id_comp_rungs_id_fk" FOREIGN KEY ("rung_id") REFERENCES "public"."comp_rungs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_score_events" ADD CONSTRAINT "comp_score_events_target_event_id_comp_score_events_id_fk" FOREIGN KEY ("target_event_id") REFERENCES "public"."comp_score_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_score_events" ADD CONSTRAINT "comp_score_events_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_staff" ADD CONSTRAINT "comp_staff_comp_id_comps_id_fk" FOREIGN KEY ("comp_id") REFERENCES "public"."comps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_staff" ADD CONSTRAINT "comp_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comp_staff" ADD CONSTRAINT "comp_staff_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comps" ADD CONSTRAINT "comps_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comps" ADD CONSTRAINT "comps_board_id_user_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."user_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comps" ADD CONSTRAINT "comps_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comp_categories_comp_position_idx" ON "comp_categories" USING btree ("comp_id","position");--> statement-breakpoint
CREATE INDEX "comp_divisions_category_idx" ON "comp_divisions" USING btree ("category_id","position");--> statement-breakpoint
CREATE INDEX "comp_entrants_category_order_idx" ON "comp_entrants" USING btree ("category_id","running_order");--> statement-breakpoint
CREATE INDEX "comp_entrants_division_idx" ON "comp_entrants" USING btree ("division_id");--> statement-breakpoint
CREATE INDEX "comp_entrants_user_idx" ON "comp_entrants" USING btree ("user_id") WHERE "comp_entrants"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "comp_entrants_category_user_idx" ON "comp_entrants" USING btree ("category_id","user_id") WHERE "comp_entrants"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "comp_rungs_category_position_idx" ON "comp_rungs" USING btree ("category_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "comp_score_events_category_seq_idx" ON "comp_score_events" USING btree ("category_id","seq");--> statement-breakpoint
CREATE INDEX "comp_staff_user_idx" ON "comp_staff" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "comps_gym_starts_idx" ON "comps" USING btree ("gym_id","starts_at");--> statement-breakpoint
CREATE INDEX "comps_board_active_idx" ON "comps" USING btree ("board_id") WHERE "comps"."status" IN ('draft', 'scheduled', 'live');