CREATE TABLE "contribution_dirty" (
	"group_key" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"reason" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contribution_overrides" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"source_id" text NOT NULL,
	"reason" text NOT NULL,
	"admin_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contribution_overrides_user_id_kind_source_id_pk" PRIMARY KEY("user_id","kind","source_id")
);
--> statement-breakpoint
CREATE TABLE "contribution_points" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"actor_id" text,
	"board_type" text,
	"layout_id" integer,
	"board_id" bigint,
	"gym_id" bigint,
	"climb_uuid" text,
	"tick_uuid" text,
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"bucket" text NOT NULL,
	"points" smallint NOT NULL,
	"config_version" integer NOT NULL,
	"earned_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	CONSTRAINT "contribution_points_points_check" CHECK ("contribution_points"."points" > 0),
	CONSTRAINT "contribution_points_category_check" CHECK ("contribution_points"."category" IN ('climbing', 'setting', 'help', 'community')),
	CONSTRAINT "contribution_points_bucket_check" CHECK (CASE WHEN "contribution_points"."category" = 'community' THEN "contribution_points"."bucket" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' ELSE "contribution_points"."bucket" ~ '^([0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])|none)$' END),
	CONSTRAINT "contribution_points_revoke_reason_check" CHECK (("contribution_points"."revoked_at" IS NULL) = ("contribution_points"."revoke_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "contribution_send_blockers" (
	"tick_uuid" text PRIMARY KEY NOT NULL,
	"tick_id" bigint NOT NULL,
	"user_id" text NOT NULL,
	"board_type" text NOT NULL,
	"canonical_climb_uuid" text NOT NULL,
	"climbed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contribution_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"feed_generation" uuid NOT NULL,
	"txid" text DEFAULT '0' NOT NULL,
	"seq" text DEFAULT '0' NOT NULL,
	"rebuild_cursor" text,
	"referral_cutoff" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contribution_state_single_row_check" CHECK ("contribution_state"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "contribution_tick_facts" (
	"tick_uuid" text PRIMARY KEY NOT NULL,
	"tick_id" bigint NOT NULL,
	"user_id" text NOT NULL,
	"board_type" text NOT NULL,
	"layout_id" integer,
	"board_id" bigint,
	"gym_id" bigint,
	"climb_uuid" text NOT NULL,
	"canonical_climb_uuid" text NOT NULL,
	"angle" integer NOT NULL,
	"status" "tick_status" NOT NULL,
	"quality" integer,
	"difficulty" integer,
	"opinion_managed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"climbed_at" timestamp with time zone NOT NULL,
	"time_precision" text
);
--> statement-breakpoint
CREATE TABLE "contribution_totals" (
	"user_id" text PRIMARY KEY NOT NULL,
	"lifetime_points" integer DEFAULT 0 NOT NULL,
	"climbing_points" integer DEFAULT 0 NOT NULL,
	"help_points" integer DEFAULT 0 NOT NULL,
	"setting_points" integer DEFAULT 0 NOT NULL,
	"community_points" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contribution_points" ADD CONSTRAINT "contribution_points_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contribution_totals" ADD CONSTRAINT "contribution_totals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contribution_points_live_source_idx" ON "contribution_points" USING btree ("user_id","kind","source_id") WHERE "contribution_points"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "contribution_points_live_bucket_idx" ON "contribution_points" USING btree ("user_id","kind","bucket") WHERE "contribution_points"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "contribution_points_user_earned_idx" ON "contribution_points" USING btree ("user_id","earned_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "contribution_points_climb_idx" ON "contribution_points" USING btree ("board_type","climb_uuid");--> statement-breakpoint
CREATE INDEX "contribution_points_actor_idx" ON "contribution_points" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "contribution_points_tick_idx" ON "contribution_points" USING btree ("tick_uuid");--> statement-breakpoint
CREATE INDEX "contribution_send_blockers_user_canonical_idx" ON "contribution_send_blockers" USING btree ("user_id","board_type","canonical_climb_uuid");--> statement-breakpoint
CREATE INDEX "contribution_send_blockers_canonical_idx" ON "contribution_send_blockers" USING btree ("board_type","canonical_climb_uuid");--> statement-breakpoint
CREATE INDEX "contribution_tick_facts_canonical_angle_idx" ON "contribution_tick_facts" USING btree ("board_type","canonical_climb_uuid","angle","created_at");--> statement-breakpoint
CREATE INDEX "contribution_tick_facts_user_created_idx" ON "contribution_tick_facts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "contribution_tick_facts_user_canonical_idx" ON "contribution_tick_facts" USING btree ("user_id","board_type","canonical_climb_uuid");