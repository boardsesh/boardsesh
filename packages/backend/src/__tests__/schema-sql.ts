/**
 * Shared schema DDL for backend tests. Consumed by globalSetup (to build the
 * template DB) and by worker-db (to hydrate newly-minted per-worker DBs).
 */

import { readFileSync } from 'node:fs';
const gymDirectoryRepairAuditSchema = readFileSync(
  new URL('../../../db/drizzle/0349_gym_directory_repair_audit.sql', import.meta.url),
  'utf8',
);
const gymDirectoryRepairActorRetentionSchema = readFileSync(
  new URL('../../../db/drizzle/0350_gym_repair_actor_retention.sql', import.meta.url),
  'utf8',
);
const gymMcpSchema = readFileSync(new URL('../../../db/drizzle/0346_hosted_gym_mcp.sql', import.meta.url), 'utf8');
const gymMcpReceiptRetentionSchema = readFileSync(
  new URL('../../../db/drizzle/0347_gym_mcp_receipt_retention.sql', import.meta.url),
  'utf8',
);
const gymMcpMetadataFreshnessSchema = readFileSync(
  new URL('../../../db/drizzle/0361_gym_mcp_metadata_freshness.sql', import.meta.url),
  'utf8',
);
const sitemapSummarySchema = readFileSync(
  new URL('../../../db/drizzle/0203_bouncy_ken_ellis.sql', import.meta.url),
  'utf8',
);
// Notification types are text in this fixture; reuse the generated conversation DDL.
const feedbackConversationSchema = readFileSync(
  new URL('../../../db/drizzle/0331_feedback_github_conversations.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter((statement) => !statement.trim().startsWith('ALTER TYPE'))
  .join('\n');
const gymReportingSchema = readFileSync(
  new URL('../../../db/drizzle/0338_gym_reporting_foundation.sql', import.meta.url),
  'utf8',
);
const gymReportingTickTimeBinding = readFileSync(
  new URL('../../../db/drizzle/0339_gym_reporting_tick_time_binding.sql', import.meta.url),
  'utf8',
);
const gymReportingAliasVenueGuard = readFileSync(
  new URL('../../../db/drizzle/0340_gym_reporting_alias_venue_guard.sql', import.meta.url),
  'utf8',
);
const gymReachObservationsSchema = readFileSync(
  new URL('../../../db/drizzle/0342_gym_reach_observations.sql', import.meta.url),
  'utf8',
);
const offlineWriteDeliverySchema = readFileSync(
  new URL('../../../db/drizzle/0332_offline_write_delivery.sql', import.meta.url),
  'utf8',
);
const boardModerationEventsSchema = readFileSync(
  new URL('../../../db/drizzle/0333_board_moderation_events.sql', import.meta.url),
  'utf8',
).replaceAll('--> statement-breakpoint', '');
// Notification types are text in this fixture, so the enum additions are skipped.
const directoryReportsSchema = readFileSync(
  new URL('../../../db/drizzle/0334_directory_reports.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter((statement) => !statement.trim().startsWith('ALTER TYPE'))
  .join('\n');
// Suggested setups on "Set up wrong" reports (migration 0341). Notification
// types are text in this fixture, so only that enum addition is skipped; the
// board moderation and resolver role enums are real types here.
const boardSetupSuggestionsSchema = readFileSync(
  new URL('../../../db/drizzle/0341_board_setup_suggestions.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter((statement) => !statement.trim().startsWith('ALTER TYPE "public"."notification_type"'))
  .join('\n');

const partnerSessionHintPrivacySchema = readFileSync(
  new URL('../../../db/drizzle/0330_session_hint_privacy.sql', import.meta.url),
  'utf8',
);
const partnerSessionSyncSchema = readFileSync(
  new URL('../../../db/drizzle/0328_partner_session_sync.sql', import.meta.url),
  'utf8',
);
const partnerSessionTriggersSchema = readFileSync(
  new URL('../../../db/drizzle/0329_partner_session_change_triggers.sql', import.meta.url),
  'utf8',
);

const partnerWorkoutRetentionSchema = readFileSync(
  new URL('../../../db/drizzle/0364_partner_workout_retention.sql', import.meta.url),
  'utf8',
);
const partnerNoticeRetentionSchema = readFileSync(
  new URL('../../../db/drizzle/0326_partner_notice_retention_7811.sql', import.meta.url),
  'utf8',
);
const partnerReviewSchema = readFileSync(
  new URL('../../../db/drizzle/0325_partner_review_7811.sql', import.meta.url),
  'utf8',
);
const partnerWebhookFairnessSchema = readFileSync(
  new URL('../../../db/drizzle/0363_partner_webhook_delivery_fairness.sql', import.meta.url),
  'utf8',
);
const partnerInitialHistorySchema = readFileSync(
  new URL('../../../db/drizzle/0324_partner_workout_initial_history.sql', import.meta.url),
  'utf8',
);
const partnerSelfServiceSchema = readFileSync(
  new URL('../../../db/drizzle/0318_partner_self_service_admin.sql', import.meta.url),
  'utf8',
);
const partnerDeveloperModerationSchema = readFileSync(
  new URL('../../../db/drizzle/0354_partner_developer_moderation.sql', import.meta.url),
  'utf8',
);
const partnerAppRegistrationsBackfill = readFileSync(
  new URL('../../../db/drizzle/0355_backfill_partner_app_registrations.sql', import.meta.url),
  'utf8',
);
const partnerDeveloperEmailSendsSchema = readFileSync(
  new URL('../../../db/drizzle/0359_partner_developer_email_sends.sql', import.meta.url),
  'utf8',
);
const partnerDeveloperEmailVouchesSchema = readFileSync(
  new URL('../../../db/drizzle/0366_partner_developer_email_vouches.sql', import.meta.url),
  'utf8',
);
const partnerRedirectOriginIndexSchema = readFileSync(
  new URL('../../../db/drizzle/0360_partner_redirect_origin_index.sql', import.meta.url),
  'utf8',
);
const partnerWorkoutWebhookSchema = readFileSync(
  new URL('../../../db/drizzle/0319_partner_workouts_webhooks.sql', import.meta.url),
  'utf8',
);
const partnerLifecycleEventsSchema = readFileSync(
  new URL('../../../db/drizzle/0320_partner_lifecycle_events.sql', import.meta.url),
  'utf8',
);
const partnerWebhookFencesSchema = readFileSync(
  new URL('../../../db/drizzle/0321_partner_webhook_delivery_fences.sql', import.meta.url),
  'utf8',
);
const partnerEventGenerationsSchema = readFileSync(
  new URL('../../../db/drizzle/0322_partner_webhook_event_generations.sql', import.meta.url),
  'utf8',
);
const partnerReconcileFairnessSchema = readFileSync(
  new URL('../../../db/drizzle/0323_partner_webhook_reconcile_fairness.sql', import.meta.url),
  'utf8',
);
const stravaReleaseSchema = readFileSync(
  new URL('../../../db/drizzle/0365_strava_release_readiness.sql', import.meta.url),
  'utf8',
);
// Reuse the existing generated account table and FK for actual social writes.
const legacyAccountsSchema = readFileSync(
  new URL('../../../db/drizzle/0016_exotic_valkyrie.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter(
    (statement) =>
      statement.trimStart().startsWith('CREATE TABLE IF NOT EXISTS "accounts"') ||
      statement.includes('ALTER TABLE "accounts" ADD CONSTRAINT'),
  )
  .join('\n');
// Public NextAuth callback proof: reuse legacy generated receipt tables. The
// namespaced verification-token tombstones intentionally have no users FK.
const legacyWebSessionSchema = readFileSync(
  new URL('../../../db/drizzle/0016_exotic_valkyrie.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter(
    (statement) =>
      statement.trimStart().startsWith('CREATE TABLE IF NOT EXISTS "sessions"') ||
      statement.trimStart().startsWith('CREATE TABLE IF NOT EXISTS "verificationTokens"') ||
      statement.includes('ALTER TABLE "sessions" ADD CONSTRAINT'),
  )
  .join('\n');
const authDenialIndexSchema = readFileSync(
  new URL('../../../db/drizzle/0309_native_denial_index.sql', import.meta.url),
  'utf8',
);
const authNativeRevocationSchema = readFileSync(
  new URL('../../../db/drizzle/0308_native_revocation_events.sql', import.meta.url),
  'utf8',
);
const authAuthoritySchema = readFileSync(
  new URL('../../../db/drizzle/0306_yielding_scrambler.sql', import.meta.url),
  'utf8',
);
const legacyWebSignoutSchema = readFileSync(
  new URL('../../../db/drizzle/0307_legacy_web_signout.sql', import.meta.url),
  'utf8',
);
const authWriterAuthoritySchema = readFileSync(
  new URL('../../../db/drizzle/0310_identity_writer_authority.sql', import.meta.url),
  'utf8',
);
const authCurrentStoreFoundationSchema = readFileSync(
  new URL('../../../db/drizzle/0291_auth_current_store_foundation.sql', import.meta.url),
  'utf8',
);
const authUidVerificationSchema = readFileSync(
  new URL('../../../db/drizzle/0292_auth_uid_email_verification.sql', import.meta.url),
  'utf8',
);
const authUidPasswordRecoverySchema = readFileSync(
  new URL('../../../db/drizzle/0293_auth_uid_password_recovery.sql', import.meta.url),
  'utf8',
);
// Per-account password guess windows (#7656), straight from the generated migration.
const authPasswordGuessWindowsSchema = readFileSync(
  new URL('../../../db/drizzle/0327_password_guess_windows.sql', import.meta.url),
  'utf8',
);
const authWebOAuthIdentitySchema = readFileSync(
  new URL('../../../db/drizzle/0294_auth_web_oauth_identity.sql', import.meta.url),
  'utf8',
);
// The tables behind partner OAuth, straight from the generated migration.
const partnerOAuthSchema = readFileSync(
  new URL('../../../db/drizzle/0296_partner_oauth_schema.sql', import.meta.url),
  'utf8',
);
// The logbook change feed, straight from the migrations so the tests run the
// triggers production runs. They are applied at the schema tail: the triggers
// need boardsesh_ticks and board_climb_aliases to exist.
const logbookChangesSchema = readFileSync(
  new URL('../../../db/drizzle/0297_logbook_changes.sql', import.meta.url),
  'utf8',
);
const logbookChangeTriggersSchema = readFileSync(
  new URL('../../../db/drizzle/0298_logbook_change_triggers.sql', import.meta.url),
  'utf8',
);
const logbookSnapshotsSchema = readFileSync(
  new URL('../../../db/drizzle/0299_logbook_snapshots.sql', import.meta.url),
  'utf8',
);
// The password-write trigger that ends partner connections, straight from the migration.
const partnerRevocationTriggerSchema = readFileSync(
  new URL('../../../db/drizzle/0300_partner_revocation_trigger.sql', import.meta.url),
  'utf8',
);
// Binds snapshots to their partner connection; needs both tables above.
const logbookSnapshotsConnectionSchema = readFileSync(
  new URL('../../../db/drizzle/0301_logbook_snapshots_connection_fk.sql', import.meta.url),
  'utf8',
);
// The publisher an app names at registration ("Made by"), with the migration's lock guard.
const partnerPublisherNameSchema = readFileSync(
  new URL('../../../db/drizzle/0302_oauth_app_publisher_name.sql', import.meta.url),
  'utf8',
);
// BA-04 PR 1: credential stamps on auth_subject_cutoffs and mobile_refresh_tokens.
const stampNewCredentialsSchema = readFileSync(
  new URL('../../../db/drizzle/0303_stamp_new_credentials.sql', import.meta.url),
  'utf8',
);
const sharedSprayDraftsSchema = readFileSync(
  new URL('../../../db/drizzle/0285_shared_spray_drafts.sql', import.meta.url),
  'utf8',
);
const climbMutationReceiptsSchema = readFileSync(
  new URL('../../../db/drizzle/0287_climb_mutation_receipts.sql', import.meta.url),
  'utf8',
);
// The circuits a climber deleted in Boardsesh (#7240), straight from the
// generated migration. The provider sync grant list names it, and the migrator
// refuses to grant on a table that does not exist.
const deletedUpstreamPlaylistsSchema = readFileSync(
  new URL('../../../db/drizzle/0288_user_deleted_upstream_playlists.sql', import.meta.url),
  'utf8',
);
import { socialEntityTypeEnum } from '@boardsesh/db/schema';

const socialEntityTypeLabels = socialEntityTypeEnum.enumValues.map((entityType) => `'${entityType}'`).join(', ');

// Install the real wall deletion triggers so resolver tests exercise offline
// tombstones as well as the row's deleted_at flag. Install at the schema tail
// after all referenced tables exist; trigger installation has no DDL ordering dependency.
const sprayWallDeletionSchema = readFileSync(
  new URL('../../../db/drizzle/0228_spray_walls_sync_deletions.sql', import.meta.url),
  'utf8',
);

const requestPushBudgetSchema = readFileSync(
  new URL('../../../db/drizzle/0368_request_notification_push_budget.sql', import.meta.url),
  'utf8',
);

// Exercise the generated migration instead of maintaining a second detection schema.
const notificationDeviceSchema = readFileSync(
  new URL('../../../db/drizzle/0259_lumpy_cerise.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter((statement) => !statement.trim().startsWith('ALTER TYPE'))
  .join('\n');
// Notification types are text in this fixture; use the generated table/FK DDL.
const detectionSchema = readFileSync(
  new URL('../../../db/drizzle/0234_shallow_the_phantom.sql', import.meta.url),
  'utf8',
);
// SW-20 (#5471) training-data columns and the review table. After the detection
// schema: `spray_wall_holds.origin_detection_id` references it.
const sprayTrainingSchema = readFileSync(
  new URL('../../../db/drizzle/0278_spray_training_data.sql', import.meta.url),
  'utf8',
);
const placesSchema = readFileSync(new URL('../../../db/drizzle/0235_places_search.sql', import.meta.url), 'utf8');
const climbNeighborsSchema = readFileSync(
  new URL('../../../db/drizzle/0236_climb_neighbors.sql', import.meta.url),
  'utf8',
);
const climbNeighborResumableBuildsSchema = readFileSync(
  new URL('../../../db/drizzle/0237_climb_neighbor_resumable_builds.sql', import.meta.url),
  'utf8',
);
const climbPopularitySchema = readFileSync(
  new URL('../../../db/drizzle/0242_climb_popularity.sql', import.meta.url),
  'utf8',
);
// The new-benchmarks ledger and the board_climb_stats real-benchmark index.
const benchmarkMarksSchema = readFileSync(
  new URL('../../../db/drizzle/0367_new_benchmark_marks.sql', import.meta.url),
  'utf8',
);
const playlistGradeSummariesSchema = readFileSync(
  new URL('../../../db/drizzle/0264_playlist_grade_summaries.sql', import.meta.url),
  'utf8',
);
const playlistLayoutSummariesSchema = readFileSync(
  new URL('../../../db/drizzle/0362_playlist_layout_summaries.sql', import.meta.url),
  'utf8',
);
const climbStatsRecomputePendingSchema = readFileSync(
  new URL('../../../db/drizzle/0246_climb_stats_recompute_pending.sql', import.meta.url),
  'utf8',
);
const climbRevisionsSchema = readFileSync(
  new URL('../../../db/drizzle/0251_climb_revisions.sql', import.meta.url),
  'utf8',
);
const providerSyncControlsSchema = readFileSync(
  new URL('../../../db/drizzle/0244_provider_sync_controls.sql', import.meta.url),
  'utf8',
);
// The account consent log and the first-party active-user table, straight from
// the generated migration so the fixture can't drift from the CHECK constraints
// the resolvers rely on.
const analyticsConsentSchema = readFileSync(
  new URL('../../../db/drizzle/0262_analytics_consent_and_user_activity.sql', import.meta.url),
  'utf8',
);

const sessionBoardsSchema = readFileSync(
  new URL('../../../db/drizzle/0055_enhanced-sessions.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter((statement) => statement.includes('"session_boards"'))
  .join('\n');
const privacySchema = readFileSync(
  new URL('../../../db/drizzle/0261_account_resource_privacy.sql', import.meta.url),
  'utf8',
);
// Contract step of #6376: the CHECK without 'climb', applied after 0261 so the
// test database rejects a climb policy exactly as production does.
const narrowedPrivacyTypeCheck = readFileSync(
  new URL('../../../db/drizzle/0282_narrow_content_privacy_type_check.sql', import.meta.url),
  'utf8',
);
// "Show to friends" (Friends' boards), on top of 0261's resource_privacy.
const listedToFollowersSchema = readFileSync(
  new URL('../../../db/drizzle/0351_resource_privacy_listed_to_followers.sql', import.meta.url),
  'utf8',
);
const anonymousOnForeignBoardsSchema = readFileSync(
  new URL('../../../db/drizzle/0266_anonymous_on_foreign_boards.sql', import.meta.url),
  'utf8',
);
// A home board's share link; straight from the generated migration, installed
// after user_boards so its foreign key and partial unique index match production.
const boardShareLinksSchema = readFileSync(
  new URL('../../../db/drizzle/0267_board_share_links.sql', import.meta.url),
  'utf8',
);
// A spray wall's LED setup, straight from the generated migration, after user_boards.
const sprayWallLedSetupsSchema = readFileSync(
  new URL('../../../db/drizzle/0304_spray_wall_led_setups.sql', import.meta.url),
  'utf8',
);
// Its shared brightness and auto-off, from the migration that added them.
const sprayWallLedBrightnessSchema = readFileSync(
  new URL('../../../db/drizzle/0317_spray_wall_led_brightness.sql', import.meta.url),
  'utf8',
);
// The workout a climber followed in a session (#6903), straight from the
// generated migration, after board_sessions and users.
const sessionWorkoutsSchema = readFileSync(
  new URL('../../../db/drizzle/0284_session_workouts.sql', import.meta.url),
  'utf8',
);

const gymInventorySchema = readFileSync(
  new URL('../../../db/drizzle/0343_gym_grade_inventory.sql', import.meta.url),
  'utf8',
);
const sprayExposureSchema = readFileSync(
  new URL('../../../db/drizzle/0344_observe_spray_inventory.sql', import.meta.url),
  'utf8',
);
export const consolidationSchema = readFileSync(
  new URL('../../../db/drizzle/0369_account_consolidation.sql', import.meta.url),
  'utf8',
);

export const schemaSQL = `
  DROP TABLE IF EXISTS logbook_snapshot_session_chunks;
  DROP TABLE IF EXISTS logbook_session_changes;
  DROP TABLE IF EXISTS "climb_mutation_receipts" CASCADE;
  DROP TABLE IF EXISTS "offline_write_deliveries" CASCADE;
  DROP TABLE IF EXISTS "spray_wall_led_setups" CASCADE;
  DROP TABLE IF EXISTS "user_deleted_upstream_playlists" CASCADE;
  DROP TYPE IF EXISTS "upstream_playlist_source";
  DROP TABLE IF EXISTS board_share_links, resource_grants, resource_privacy, content_privacy, user_follow_requests, session_boards CASCADE;
  DROP TABLE IF EXISTS "board_session_queues" CASCADE;
  DROP TABLE IF EXISTS "session_health_kit_workouts" CASCADE;
  DROP TABLE IF EXISTS "session_workouts" CASCADE;
  DROP TABLE IF EXISTS "board_session_participants" CASCADE;
  DROP TABLE IF EXISTS "board_sessions" CASCADE;
  DROP TABLE IF EXISTS "user_climb_percentiles" CASCADE;
  DROP TABLE IF EXISTS "user_credentials" CASCADE;
  DROP TABLE IF EXISTS "accounts" CASCADE;
  DROP TABLE IF EXISTS "sessions";
  DROP TABLE IF EXISTS "verificationTokens";
  DROP TABLE IF EXISTS "users" CASCADE;

  CREATE TABLE IF NOT EXISTS "users" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text,
    "email" text NOT NULL,
    "emailVerified" timestamp,
    "image" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );

  ${legacyAccountsSchema}
  ${legacyWebSessionSchema}

  CREATE TABLE IF NOT EXISTS "user_credentials" (
    "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "password_hash" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );

  CREATE TABLE IF NOT EXISTS "user_climb_percentiles" (
    "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "total_distinct_climbs" integer DEFAULT 0 NOT NULL,
    "percentile" double precision DEFAULT 0 NOT NULL,
    "total_active_users" integer DEFAULT 0 NOT NULL,
    "computed_at" timestamp DEFAULT now() NOT NULL
  );

  -- Declared here rather than with the other enums further down: board_sessions
  -- below is typed against it, and the CREATE TABLE would fail on an unknown type.
  -- The EXCEPTION guard keeps a re-apply from aborting the whole transaction.
  DO $$ BEGIN
    CREATE TYPE session_origin AS ENUM ('explicit', 'inferred');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  CREATE TABLE IF NOT EXISTS "board_sessions" (
    "id" text PRIMARY KEY NOT NULL,
    -- Nullable: inferred sessions are rebuilt from ticks that may span boards.
    "board_path" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "last_activity" timestamp DEFAULT now() NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "latitude" double precision,
    "longitude" double precision,
    "discoverable" boolean DEFAULT false NOT NULL,
    "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "name" text,
    "board_id" bigint,
    "goal" text,
    "notes" text,
    "is_public" boolean DEFAULT true NOT NULL,
    "started_at" timestamp,
    "ended_at" timestamp,
    "timezone" text,
    "is_permanent" boolean DEFAULT false NOT NULL,
    "color" text,
    "origin" session_origin DEFAULT 'explicit' NOT NULL,
    "anchor_tick_id" bigint,
    "user_edited" boolean DEFAULT false NOT NULL,
    CONSTRAINT "board_sessions_status_check" CHECK (status IN ('active', 'inactive', 'ended')),
    -- Mirrors the board_sessions_explicit_board_path_check migration (packages/db):
    -- an explicit session must always have a board path, so tests exercise the
    -- same constraint production has.
    CONSTRAINT "board_sessions_explicit_board_path_check" CHECK (origin <> 'explicit' OR board_path IS NOT NULL)
  );

  -- Two concurrent reconciliations of the same unassigned run would otherwise both
  -- create a session on the same anchor. Present here so tests exercise the same
  -- constraint production has.
  CREATE UNIQUE INDEX IF NOT EXISTS "board_sessions_anchor_tick_idx"
    ON "board_sessions" ("anchor_tick_id") WHERE "origin" = 'inferred';

  CREATE TABLE IF NOT EXISTS "session_health_kit_workouts" (
    "session_id" text NOT NULL REFERENCES "board_sessions"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "workout_id" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("session_id", "user_id")
  );

  CREATE TABLE IF NOT EXISTS "board_session_participants" (
    "session_id" text NOT NULL REFERENCES "board_sessions"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "joined_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("session_id", "user_id")
  );

  CREATE TABLE IF NOT EXISTS "board_session_queues" (
    "session_id" text PRIMARY KEY NOT NULL REFERENCES "board_sessions"("id") ON DELETE CASCADE,
    "queue" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "current_climb_queue_item" jsonb DEFAULT 'null'::jsonb,
    "version" integer DEFAULT 1 NOT NULL,
    "sequence" integer DEFAULT 0 NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );

  DROP TABLE IF EXISTS "activity_push_tokens" CASCADE;
  CREATE TABLE IF NOT EXISTS "activity_push_tokens" (
    "token" text PRIMARY KEY NOT NULL,
    "session_id" text NOT NULL REFERENCES "board_sessions"("id") ON DELETE CASCADE,
    "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "activity_push_tokens_session_idx" ON "activity_push_tokens" ("session_id");
  CREATE INDEX IF NOT EXISTS "activity_push_tokens_user_idx" ON "activity_push_tokens" ("user_id");
  CREATE INDEX IF NOT EXISTS "activity_push_tokens_updated_at_idx" ON "activity_push_tokens" ("updated_at");

  DROP TABLE IF EXISTS "mobile_refresh_tokens" CASCADE;
  CREATE TABLE IF NOT EXISTS "mobile_refresh_tokens" (
    "id" text PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "token_hash" text NOT NULL,
    "expires_at" timestamp NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "revoked_at" timestamp
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "mobile_refresh_tokens_token_hash_idx" ON "mobile_refresh_tokens" ("token_hash");
  CREATE INDEX IF NOT EXISTS "mobile_refresh_tokens_user_id_idx" ON "mobile_refresh_tokens" ("user_id");
  CREATE INDEX IF NOT EXISTS "mobile_refresh_tokens_expires_at_idx" ON "mobile_refresh_tokens" ("expires_at");
  CREATE INDEX IF NOT EXISTS "mobile_refresh_tokens_revoked_at_partial_idx" ON "mobile_refresh_tokens" ("revoked_at") WHERE "revoked_at" IS NOT NULL;

  CREATE INDEX IF NOT EXISTS "board_sessions_location_idx" ON "board_sessions" ("latitude", "longitude");
  CREATE INDEX IF NOT EXISTS "board_sessions_discoverable_idx" ON "board_sessions" ("discoverable");
  CREATE INDEX IF NOT EXISTS "board_sessions_user_idx" ON "board_sessions" ("created_by_user_id");
  CREATE INDEX IF NOT EXISTS "board_sessions_status_idx" ON "board_sessions" ("status");
  CREATE INDEX IF NOT EXISTS "board_sessions_last_activity_idx" ON "board_sessions" ("last_activity");
  CREATE INDEX IF NOT EXISTS "board_sessions_discovery_idx" ON "board_sessions" ("discoverable", "status", "last_activity");
  CREATE INDEX IF NOT EXISTS "session_health_kit_workouts_session_idx" ON "session_health_kit_workouts" ("session_id");
  CREATE INDEX IF NOT EXISTS "session_health_kit_workouts_user_idx" ON "session_health_kit_workouts" ("user_id");
  CREATE INDEX IF NOT EXISTS "board_session_participants_session_idx" ON "board_session_participants" ("session_id");
  CREATE INDEX IF NOT EXISTS "board_session_participants_user_idx" ON "board_session_participants" ("user_id");

  DROP TABLE IF EXISTS "esp32_controllers" CASCADE;
  CREATE TABLE IF NOT EXISTS "esp32_controllers" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "user_id" text REFERENCES "users"("id") ON DELETE CASCADE,
    "api_key" varchar(64) UNIQUE NOT NULL,
    "name" varchar(100),
    "board_name" varchar(20) NOT NULL,
    "layout_id" integer NOT NULL,
    "size_id" integer NOT NULL,
    "set_ids" varchar(100) NOT NULL,
    "authorized_session_id" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "last_seen_at" timestamp
  );

  CREATE INDEX IF NOT EXISTS "esp32_controllers_user_idx" ON "esp32_controllers" ("user_id");
  CREATE INDEX IF NOT EXISTS "esp32_controllers_api_key_idx" ON "esp32_controllers" ("api_key");
  CREATE INDEX IF NOT EXISTS "esp32_controllers_session_idx" ON "esp32_controllers" ("authorized_session_id");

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
  CREATE INDEX IF NOT EXISTS "board_climb_stats_history_lookup_idx" ON "board_climb_stats_history" ("board_type", "climb_uuid", "angle");

  -- Mirrors packages/db schema/boards/unified.ts boardSharedSyncs. Per-board
  -- sync cursors; the weekly gate (weekly-gate.ts) stores its "last run"
  -- watermark here under a synthetic __local_* table_name.
  DROP TABLE IF EXISTS "board_shared_syncs" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_shared_syncs" (
    "board_type" text NOT NULL,
    "table_name" text NOT NULL,
    "last_synchronized_at" text,
    "metadata" jsonb,
    PRIMARY KEY ("board_type", "table_name")
  );

  DO $$ BEGIN
    CREATE TYPE tick_status AS ENUM ('flash', 'send', 'attempt');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  DO $$ BEGIN
    CREATE TYPE tick_origin AS ENUM ('native', 'aurora_pull', 'kilter_pull', 'json_import', 'moonboard_import');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  -- gym_members.role is a real enum in prod. The merge's member-collapse upsert
  -- builds an enum-typed CASE value (not just a string-equality read), so the
  -- test schema needs the actual type, not a text column.
  DO $$ BEGIN
    CREATE TYPE gym_member_role AS ENUM ('admin', 'editor', 'member');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  DO $$ BEGIN
    CREATE TYPE kilter_table_type AS ENUM ('logs', 'attempts');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  -- Aurora's claim UPDATE casts to the production enum. A text-only fixture
  -- hid that write path until the interrupted-import claim regressions.
  DO $$ BEGIN
    CREATE TYPE aurora_table_type AS ENUM ('ascents', 'bids');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;

  DROP TABLE IF EXISTS "boardsesh_ticks" CASCADE;
  CREATE TABLE IF NOT EXISTS "boardsesh_ticks" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "user_id" text NOT NULL,
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "climb_revision" integer,
    "angle" integer NOT NULL,
    "is_mirror" boolean DEFAULT false,
    "origin" tick_origin NOT NULL DEFAULT 'native',
    "status" tick_status NOT NULL,
    "attempt_count" integer NOT NULL DEFAULT 1,
    "quality" integer,
    "difficulty" integer,
    "is_benchmark" boolean DEFAULT false,
    "comment" text DEFAULT '',
    "climbed_at" timestamp NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "session_id" text,
    "board_id" bigint,
    "aurora_type" aurora_table_type,
    "aurora_id" text,
    "aurora_synced_at" timestamp,
    "aurora_sync_error" text,
    "kilter_type" kilter_table_type,
    "kilter_id" text,
    "kilter_synced_at" timestamp,
    "kilter_sync_error" text,
    "kilter_detached_at" timestamp
  );
  -- Mirror the prod cross-system unique indexes so the aurora/kilter sync and
  -- JSON-import upserts (ON CONFLICT (aurora_id) / (kilter_id)) resolve an
  -- arbiter index. Postgres allows many NULLs under a unique index, so pending
  -- (unsynced) ticks are unaffected.
  CREATE INDEX IF NOT EXISTS "boardsesh_ticks_board_climbed_at_idx" ON "boardsesh_ticks" ("board_id", "climbed_at");
  CREATE UNIQUE INDEX IF NOT EXISTS "boardsesh_ticks_aurora_id_unique" ON "boardsesh_ticks" ("aurora_id");
  CREATE UNIQUE INDEX IF NOT EXISTS "boardsesh_ticks_kilter_id_unique" ON "boardsesh_ticks" ("kilter_id");

  DROP TABLE IF EXISTS "board_placements" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_placements" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "layout_id" integer,
    "hole_id" integer,
    "set_id" integer,
    "default_placement_role_id" integer,
    PRIMARY KEY ("board_type", "id")
  );

  -- Remaining Aurora catalog tables. The direct-Aurora unified importer's
  -- provenance-scoped clear (clearAuroraBoardData, issue #3540) DELETEs from
  -- every board catalog table; these stubs let that clear run against the test
  -- DB. Minimal (no cross-table FKs) — the tests never insert into them.
  CREATE TABLE IF NOT EXISTS "board_attempts" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "position" integer,
    "name" text,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_kits" (
    "board_type" text NOT NULL,
    "serial_number" text NOT NULL,
    "name" text,
    "is_autoconnect" boolean NOT NULL,
    "is_listed" boolean NOT NULL,
    "created_at" text NOT NULL,
    "updated_at" text NOT NULL,
    PRIMARY KEY ("board_type", "serial_number")
  );

  CREATE TABLE IF NOT EXISTS "board_products" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "name" text,
    "is_listed" boolean,
    "password" text,
    "min_count_in_frame" integer,
    "max_count_in_frame" integer,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_sets" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "name" text,
    "hsm" integer,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_users" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "username" text,
    "created_at" text,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_layouts" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "product_id" integer,
    "name" text,
    "instagram_caption" text,
    "is_mirrored" boolean,
    "is_listed" boolean,
    "password" text,
    "created_at" text,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_product_sizes" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "product_id" integer NOT NULL,
    "edge_left" integer,
    "edge_right" integer,
    "edge_bottom" integer,
    "edge_top" integer,
    "name" text,
    "description" text,
    "image_filename" text,
    "position" integer,
    "is_listed" boolean,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_holes" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "product_id" integer,
    "name" text,
    "x" integer,
    "y" integer,
    "mirrored_hole_id" integer,
    "mirror_group" integer DEFAULT 0,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_placement_roles" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "product_id" integer,
    "position" integer,
    "name" text,
    "full_name" text,
    "led_color" text,
    "screen_color" text,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_leds" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "product_size_id" integer,
    "hole_id" integer,
    "position" integer,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_product_sizes_layouts_sets" (
    "board_type" text NOT NULL,
    "id" integer NOT NULL,
    "product_size_id" integer,
    "layout_id" integer,
    "set_id" integer,
    "image_filename" text,
    "is_listed" boolean,
    PRIMARY KEY ("board_type", "id")
  );

  CREATE TABLE IF NOT EXISTS "board_walls" (
    "board_type" text NOT NULL,
    "uuid" text NOT NULL,
    "user_id" integer,
    "name" text,
    "product_id" integer,
    "is_adjustable" boolean,
    "angle" integer,
    "layout_id" integer,
    "product_size_id" integer,
    "hsm" integer,
    "serial_number" text,
    "created_at" text,
    PRIMARY KEY ("board_type", "uuid")
  );

  CREATE TABLE IF NOT EXISTS "board_user_syncs" (
    "board_type" text NOT NULL,
    "user_id" integer NOT NULL,
    "table_name" text NOT NULL,
    "last_synchronized_at" text,
    PRIMARY KEY ("board_type", "user_id", "table_name")
  );

  CREATE TABLE IF NOT EXISTS "board_circuits" (
    "board_type" text NOT NULL,
    "uuid" text NOT NULL,
    "name" text,
    "description" text,
    "color" text,
    "user_id" integer,
    "is_public" boolean,
    "created_at" text,
    "updated_at" text,
    PRIMARY KEY ("board_type", "uuid")
  );

  CREATE TABLE IF NOT EXISTS "board_circuits_climbs" (
    "board_type" text NOT NULL,
    "circuit_uuid" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "position" integer,
    PRIMARY KEY ("board_type", "circuit_uuid", "climb_uuid")
  );

  CREATE TABLE IF NOT EXISTS "board_tags" (
    "board_type" text NOT NULL,
    "entity_uuid" text NOT NULL,
    "user_id" integer NOT NULL,
    "name" text NOT NULL,
    "is_listed" boolean,
    PRIMARY KEY ("board_type", "entity_uuid", "user_id", "name")
  );

  DROP TABLE IF EXISTS "board_climb_holds" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_climb_holds" (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "hold_id" integer NOT NULL,
    "frame_number" integer NOT NULL,
    "hold_state" text NOT NULL,
    "created_at" timestamp DEFAULT now(),
    PRIMARY KEY ("board_type", "climb_uuid", "hold_id")
  );

  DROP TABLE IF EXISTS "user_board_mappings" CASCADE;
  CREATE TABLE IF NOT EXISTS "user_board_mappings" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_type" text NOT NULL,
    "board_user_id" integer,
    "board_user_id_text" text,
    "board_username" text,
    "linked_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_user_board_mapping" ON "user_board_mappings" ("user_id", "board_type");
  CREATE INDEX IF NOT EXISTS "board_user_mapping_idx" ON "user_board_mappings" ("board_type", "board_user_id");

  -- Mirrors packages/db schema/auth/mappings.ts auroraCredentials. The
  -- duplicate-link guard reads (board_type, aurora_user_id, sync_status) here;
  -- the unique index enforces one credential per (user, board).
  DROP TABLE IF EXISTS "aurora_credentials" CASCADE;
  CREATE TABLE IF NOT EXISTS "aurora_credentials" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_type" text NOT NULL,
    "encrypted_username" text,
    "encrypted_password" text,
    "encrypted_refresh_token" text,
    "aurora_user_id" integer,
    "aurora_token" text,
    "last_sync_at" timestamp,
    "last_sync_attempt_at" timestamp,
    "sync_status" text DEFAULT 'pending' NOT NULL,
    "sync_error" text,
    "credential_failure_count" integer DEFAULT 0 NOT NULL,
    "last_credential_failure_at" timestamp,
    "consecutive_failures" integer DEFAULT 0 NOT NULL,
    "last_sync_error" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_user_board_credential" ON "aurora_credentials" ("user_id", "board_type");
  CREATE INDEX IF NOT EXISTS "aurora_credentials_user_idx" ON "aurora_credentials" ("user_id");

  -- user-data-export resolver joins these (playlists/favorites). Minimal DDL
  -- covering only the columns the export queries read.
  DROP TABLE IF EXISTS "playlist_climbs" CASCADE;
  DROP TABLE IF EXISTS "playlist_ownership" CASCADE;
  DROP TABLE IF EXISTS "playlists" CASCADE;
  DROP TABLE IF EXISTS "user_favorites" CASCADE;

  CREATE TABLE IF NOT EXISTS "playlists" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "board_type" text NOT NULL,
    "layout_id" integer,
    "name" text NOT NULL,
    "description" text,
    "is_public" boolean DEFAULT false NOT NULL,
    "color" text,
    "icon" text,
    "aurora_type" text,
    "aurora_id" text,
    "aurora_synced_at" timestamp,
    "kilter_type" text,
    "kilter_id" text,
    "kilter_synced_at" timestamp,
    "generated_recommendation" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "last_accessed_at" timestamp
  );
  -- The two GLOBAL (non-partial) uniques the sync writers conflict on. Without
  -- them Postgres' "NULLs are distinct" behaviour — the whole cause of the
  -- kilter playlist duplication in #4707 — is unreproducible in the test DB,
  -- and an ON CONFLICT (kilter_id) would fail outright for want of an index.
  CREATE UNIQUE INDEX IF NOT EXISTS "playlists_aurora_id_idx" ON "playlists" ("aurora_id");
  CREATE UNIQUE INDEX IF NOT EXISTS "playlists_kilter_id_idx" ON "playlists" ("kilter_id");

  CREATE TABLE IF NOT EXISTS "playlist_ownership" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "playlist_id" bigint NOT NULL REFERENCES "playlists"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "role" text DEFAULT 'owner' NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_playlist_ownership" ON "playlist_ownership" ("playlist_id", "user_id");

  CREATE TABLE IF NOT EXISTS "playlist_climbs" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "playlist_id" bigint NOT NULL REFERENCES "playlists"("id") ON DELETE CASCADE,
    "climb_uuid" text NOT NULL,
    "angle" integer,
    "position" integer DEFAULT 0 NOT NULL,
    "added_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_playlist_climb" ON "playlist_climbs" ("playlist_id", "climb_uuid");

  CREATE TABLE IF NOT EXISTS "user_playlist_pins" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "playlist_id" bigint NOT NULL REFERENCES "playlists"("id") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_user_playlist_pin" ON "user_playlist_pins" ("user_id", "playlist_id");

  CREATE TABLE IF NOT EXISTS "user_favorites" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_name" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "angle" integer NOT NULL DEFAULT 40,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );

  -- Follow tables (mirrors packages/db/src/schema/app/follows.ts) so the
  -- sync*Follows resolvers' user scoping is exercisable in tests.
  DROP TABLE IF EXISTS "user_follows" CASCADE;
  CREATE TABLE IF NOT EXISTS "user_follows" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "follower_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "following_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_user_follow" ON "user_follows" ("follower_id", "following_id");

  DROP TABLE IF EXISTS "setter_follows" CASCADE;
  CREATE TABLE IF NOT EXISTS "setter_follows" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "follower_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "setter_username" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_setter_follow" ON "setter_follows" ("follower_id", "setter_username");

  DROP TABLE IF EXISTS "playlist_follows" CASCADE;
  CREATE TABLE IF NOT EXISTS "playlist_follows" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "follower_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "playlist_uuid" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_playlist_follow" ON "playlist_follows" ("follower_id", "playlist_uuid");

  DROP TABLE IF EXISTS "user_profiles" CASCADE;
  CREATE TABLE IF NOT EXISTS "user_profiles" (
    "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "display_name" text,
    "avatar_url" text,
    "instagram_url" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );

  CREATE TABLE IF NOT EXISTS "gyms" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "name" text NOT NULL,
    "slug" text,
    "owner_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "address" text,
    "website" text,
    "contact_email" text,
    "contact_phone" text,
    "latitude" double precision,
    "longitude" double precision,
    "is_public" boolean DEFAULT true NOT NULL,
    "is_listed" boolean DEFAULT true NOT NULL,
    "description" text,
    "hours" text,
    "hours_updated_at" timestamp,
    "image_url" text,
    "logo_url" text,
    "brand_primary_color" text,
    "brand_accent_color" text,
    "brand_background_color" text,
    "merged_into_gym_id" bigint REFERENCES "gyms"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "deleted_at" timestamp,
    "sync_frozen_at" timestamp,
    "website_vouched_by_owner" boolean DEFAULT false NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "gyms_merged_into_idx" ON "gyms" ("merged_into_gym_id") WHERE "merged_into_gym_id" IS NOT NULL;
  -- "gyms" is CREATE TABLE IF NOT EXISTS with no preceding DROP, and the
  -- per-worker test DBs persist between runs, so a column added to the block
  -- above never lands on a DB that already exists. Backfill it here.
  ALTER TABLE "gyms" ADD COLUMN IF NOT EXISTS "hours" text;
  ALTER TABLE "gyms" ADD COLUMN IF NOT EXISTS "hours_updated_at" timestamp;
  ALTER TABLE "gyms" ADD COLUMN IF NOT EXISTS "is_listed" boolean DEFAULT true NOT NULL;

  DROP TABLE IF EXISTS "user_boards" CASCADE;
  CREATE TABLE IF NOT EXISTS "user_boards" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "slug" text NOT NULL,
    "owner_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_type" text NOT NULL,
    "layout_id" bigint NOT NULL,
    "size_id" bigint NOT NULL,
    "set_ids" text NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "location_name" text,
    "latitude" double precision,
    "longitude" double precision,
    "is_public" boolean DEFAULT true NOT NULL,
    "is_unlisted" boolean DEFAULT false NOT NULL,
    "hide_location" boolean DEFAULT false NOT NULL,
    "is_owned" boolean DEFAULT true NOT NULL,
    "angle" bigint DEFAULT 40 NOT NULL,
    "is_angle_adjustable" boolean DEFAULT true NOT NULL,
    "has_leds" boolean DEFAULT true NOT NULL,
    "lit_by_wall_device" boolean DEFAULT false NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "serial_number" text,
    "timer_name" text,
    "gym_id" bigint,
    "presence_seq" bigint DEFAULT 0 NOT NULL,
    "deleted_at" timestamp,
    "sync_frozen_at" timestamp,
    "merged_into_board_uuid" text
  );
  -- Board presence: serials are not globally unique (the supplier reuses them),
  -- so a serial may map to many active boards. We only forbid one owner binding
  -- the same serial to two of their own boards OF THE SAME TYPE — Aurora runs a
  -- separate serial sequence per board app, so a Kilter #12345 and a Tension
  -- #12345 are different controllers one owner may legitimately hold.
  -- Excludes the system user (seeded public catalog boards) so the location
  -- sync can mirror the upstream catalog's duplicate serials verbatim.
  -- Dropped first: worker databases are reused across runs, so a bare
  -- CREATE ... IF NOT EXISTS would leave the narrower (owner, serial) index in
  -- place and the widened definition would never land.
  DROP INDEX IF EXISTS "user_boards_unique_owner_serial";
  CREATE UNIQUE INDEX IF NOT EXISTS "user_boards_unique_owner_serial"
    ON "user_boards" ("owner_id", "board_type", "serial_number")
    WHERE "serial_number" IS NOT NULL AND "serial_number" <> '' AND "deleted_at" IS NULL AND "owner_id" != '00000000-0000-0000-0000-000000000000';
  CREATE INDEX IF NOT EXISTS "user_boards_serial_idx"
    ON "user_boards" ("serial_number")
    WHERE "serial_number" IS NOT NULL AND "serial_number" <> '' AND "deleted_at" IS NULL;
  -- Owner+config lookup for createBoard's duplicate check (mirrors the prod
  -- partial index). NOT unique: the same config legitimately exists at two
  -- different gyms (#4166), so createBoard enforces "same config AND same
  -- place" in the resolver instead. The DROP handles a test DB created before
  -- migration 0189, where the old unique index would still be present and
  -- CREATE INDEX IF NOT EXISTS would silently leave it in place.
  DROP INDEX IF EXISTS "user_boards_unique_owner_config";
  CREATE INDEX IF NOT EXISTS "user_boards_owner_config_idx"
    ON "user_boards" ("owner_id", "board_type", "layout_id", "size_id", "set_ids")
    WHERE "deleted_at" IS NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS "user_boards_unique_slug"
    ON "user_boards" ("slug")
    WHERE "deleted_at" IS NULL;

  -- Follow/member tables that searchGyms/searchBoards enrichment reads (counts +
  -- follow/member status). The role column is plain text here (prod uses an
  -- enum); the resolvers only read the string value.
  DROP TABLE IF EXISTS "gym_members" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_members" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "gym_id" bigint NOT NULL REFERENCES "gyms"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "role" gym_member_role NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "gym_members_unique_gym_user" ON "gym_members" ("gym_id", "user_id");

  DROP TABLE IF EXISTS "gym_follows" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_follows" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "gym_id" bigint NOT NULL REFERENCES "gyms"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "gym_follows_unique_gym_user" ON "gym_follows" ("gym_id", "user_id");

  -- Maps upstream provider source keys (e.g. "kilter:123") to the canonical gym.
  -- findSimilarGyms reads the source-key prefixes to surface provider origins.
  DROP TABLE IF EXISTS "location_sync_gym_sources" CASCADE;
  CREATE TABLE IF NOT EXISTS "location_sync_gym_sources" (
    "source_key" text PRIMARY KEY NOT NULL,
    "gym_id" bigint NOT NULL REFERENCES "gyms"("id") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    -- When this gym's walls were last read from Aurora's authenticated per-gym
    -- endpoint. NULL means never read; the crawl queues those first.
    "walls_crawled_at" timestamp
  );

  DROP TABLE IF EXISTS "board_follows" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_follows" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_uuid" text NOT NULL REFERENCES "user_boards"("uuid") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "board_follows_unique_user_board" ON "board_follows" ("user_id", "board_uuid");

  -- "Tell me about new climbs on this layout" (migration 0050). A spray reset
  -- carries these from the archived wall's layout to its successor's.
  CREATE TABLE IF NOT EXISTS "new_climb_subscriptions" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_type" text NOT NULL,
    "layout_id" integer NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "new_climb_subscriptions_unique_user_board_layout"
    ON "new_climb_subscriptions" ("user_id", "board_type", "layout_id");

  -- Auto-recorded serial→config rows + the user's remembered board choice for a
  -- serial (board_uuid). Resolver reads this to skip the disambiguation prompt.
  CREATE TABLE IF NOT EXISTS "user_board_serials" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "serial_number" text NOT NULL,
    "board_name" text NOT NULL,
    "layout_id" bigint NOT NULL,
    "size_id" bigint NOT NULL,
    "set_ids" text NOT NULL,
    "api_level" integer,
    "board_uuid" text REFERENCES "user_boards"("uuid") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  -- Keyed on board_name too: one user can record both a Kilter #12345 and a
  -- Tension #12345. Dropped first for the same reused-worker-database reason as
  -- user_boards_unique_owner_serial above.
  DROP INDEX IF EXISTS "user_board_serials_unique_user_serial";
  CREATE UNIQUE INDEX IF NOT EXISTS "user_board_serials_unique_user_serial"
    ON "user_board_serials" ("user_id", "board_name", "serial_number");
  CREATE INDEX IF NOT EXISTS "user_board_serials_serial_idx" ON "user_board_serials" ("serial_number");
  CREATE INDEX IF NOT EXISTS "user_board_serials_board_uuid_idx" ON "user_board_serials" ("board_uuid");

  -- Durable per-board send log (dwell-gated). Distinct from boardsesh_ticks: the
  -- raw wall-push stream, no flash/send/attempt status.
  DROP TABLE IF EXISTS "board_climb_events" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_climb_events" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "board_id" bigint NOT NULL REFERENCES "user_boards"("id") ON DELETE CASCADE,
    "board_type" text NOT NULL,
    "source" text DEFAULT 'boardsesh' NOT NULL,
    "external_occurrence_key" text,
    "external_display_name" text,
    "climb_uuid" text NOT NULL,
    "angle" integer,
    "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "session_id" text REFERENCES "board_sessions"("id") ON DELETE SET NULL,
    "seq" bigint NOT NULL,
    "frames" text,
    "name" text,
    "grade" text,
    "setter" text,
    "confirmed_at" timestamp NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "board_climb_events_board_seq_unique" ON "board_climb_events" ("board_id", "seq");
  CREATE INDEX IF NOT EXISTS "board_climb_events_session_idx" ON "board_climb_events" ("session_id");
  DROP TABLE IF EXISTS "kilter_aurora_benchmarks";
CREATE TABLE "kilter_aurora_benchmarks" (
	"climb_uuid" text NOT NULL,
	"angle" integer NOT NULL,
	"benchmark_difficulty" double precision NOT NULL,
	"captured_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "kilter_aurora_benchmarks_climb_uuid_angle_pk" PRIMARY KEY("climb_uuid","angle")
);
  DROP TABLE IF EXISTS "kilter_wall_sources";
CREATE TABLE "kilter_wall_sources" (
	"source_key" text PRIMARY KEY NOT NULL,
	"source_board_uuid" text NOT NULL,
	"gym_uuid" text NOT NULL,
	"product_layout_uuid" text NOT NULL,
	"wall_uuid" text NOT NULL,
	"layout_id" integer NOT NULL,
	"size_id" integer NOT NULL,
	"set_ids" text NOT NULL,
	"is_listed" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

ALTER TABLE "kilter_wall_sources" ADD CONSTRAINT "kilter_wall_sources_source_board_uuid_user_boards_uuid_fk" FOREIGN KEY ("source_board_uuid") REFERENCES "public"."user_boards"("uuid") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "kilter_wall_sources_board_idx" ON "kilter_wall_sources" USING btree ("source_board_uuid");
DROP TABLE IF EXISTS "aurora_wall_sources";
CREATE TABLE "aurora_wall_sources" (
  "source_key" text PRIMARY KEY,
  "source_board_uuid" text REFERENCES "user_boards"("uuid") ON DELETE CASCADE,
  "board_type" text NOT NULL,
  "gym_user_id" integer NOT NULL,
  "wall_uuid" text NOT NULL,
  "serial_number" text NOT NULL,
  "layout_id" integer NOT NULL,
  "size_id" integer NOT NULL,
  "set_ids" text NOT NULL,
  "is_listed" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX "aurora_wall_sources_board_idx" ON "aurora_wall_sources"("source_board_uuid");
CREATE INDEX "aurora_wall_sources_serial_idx" ON "aurora_wall_sources"("board_type", "serial_number");
CREATE INDEX "aurora_wall_sources_gym_idx" ON "aurora_wall_sources"("board_type", "gym_user_id");

CREATE UNIQUE INDEX "board_climb_events_external_occurrence_unique" ON "board_climb_events" USING btree ("source","external_occurrence_key");
CREATE INDEX "board_climb_events_chronological_idx" ON "board_climb_events" USING btree ("board_id","confirmed_at","seq");


  DROP TABLE IF EXISTS "integration_exports" CASCADE;
  DROP TABLE IF EXISTS "integration_credentials" CASCADE;

  CREATE TABLE IF NOT EXISTS "integration_credentials" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "provider" text NOT NULL,
    "encrypted_access_token" text,
    "encrypted_refresh_token" text,
    "token_expires_at" timestamp,
    "external_account_id" text,
    "external_account_name" text,
    "scopes" text,
    "auto_sync_enabled" boolean DEFAULT true NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "last_error" text,
    "last_sync_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_user_integration" ON "integration_credentials" ("user_id","provider");

  CREATE TABLE IF NOT EXISTS "integration_exports" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "provider" text NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "session_type" text NOT NULL,
    "session_id" text NOT NULL,
    "external_activity_id" text,
    "status" text NOT NULL,
    "error" text,
    "synced_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "unique_integration_export" ON "integration_exports" ("provider","user_id","session_type","session_id");
  ${stravaReleaseSchema}

  -- Match production: enum/text comparisons and recursive UNIONs have different
  -- PostgreSQL typing rules, so plain text here hides real query failures.
  DO $$ BEGIN
    CREATE TYPE social_entity_type AS ENUM (${socialEntityTypeLabels});
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  DROP TABLE IF EXISTS "vote_counts" CASCADE;
  CREATE TABLE IF NOT EXISTS "vote_counts" (
    "entity_type" social_entity_type NOT NULL,
    "entity_id" text NOT NULL,
    "upvotes" integer DEFAULT 0 NOT NULL,
    "downvotes" integer DEFAULT 0 NOT NULL,
    "score" integer DEFAULT 0 NOT NULL,
    "hot_score" double precision DEFAULT 0 NOT NULL,
    "created_at" timestamp NOT NULL,
    PRIMARY KEY ("entity_type", "entity_id")
  );

  DROP TABLE IF EXISTS "comments" CASCADE;
  CREATE TABLE IF NOT EXISTS "comments" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "entity_type" social_entity_type NOT NULL,
    "entity_id" text NOT NULL,
    "parent_comment_id" bigint,
    "body" text NOT NULL,
    "release_context" jsonb,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "deleted_at" timestamp
  );
  CREATE INDEX IF NOT EXISTS "comments_entity_created_at_idx" ON "comments" ("entity_type", "entity_id", "created_at");

  -- Votes on a comment/tick/climb/etc.
  DROP TABLE IF EXISTS "votes" CASCADE;
  CREATE TABLE IF NOT EXISTS "votes" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "entity_type" social_entity_type NOT NULL,
    "entity_id" text NOT NULL,
    "value" integer NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "votes_unique_user_entity" ON "votes" ("user_id", "entity_type", "entity_id");
  CREATE INDEX IF NOT EXISTS "votes_entity_idx" ON "votes" ("entity_type", "entity_id");

  -- Per-user activity feed rows (ascent/new_climb/comment/etc.), fanned out on
  -- write. Keep the entity enum; the unrelated activity type stays text here.
  DROP TABLE IF EXISTS "feed_items" CASCADE;
  CREATE TABLE IF NOT EXISTS "feed_items" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "recipient_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "actor_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "type" text NOT NULL,
    "entity_type" social_entity_type NOT NULL,
    "entity_id" text NOT NULL,
    "board_uuid" text,
    "metadata" jsonb,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "feed_items_recipient_created_at_idx" ON "feed_items" ("recipient_id", "created_at" DESC, "id" DESC);
  CREATE INDEX IF NOT EXISTS "feed_items_entity_type_entity_id_idx" ON "feed_items" ("entity_type", "entity_id");

  -- User notifications retain the production entity enum. Notification type
  -- remains text in this fixture.
  DROP TABLE IF EXISTS "notifications" CASCADE;
  CREATE TABLE IF NOT EXISTS "notifications" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "recipient_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "actor_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "type" text NOT NULL,
    "entity_type" social_entity_type,
    "entity_id" text,
    "comment_id" bigint REFERENCES "comments"("id") ON DELETE SET NULL,
    "read_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "notifications_recipient_created_at_idx" ON "notifications" ("recipient_id", "created_at");
  DROP TABLE IF EXISTS "notification_deliveries";
  DROP TABLE IF EXISTS "notification_devices";
  ${notificationDeviceSchema}
  DROP TABLE IF EXISTS request_notification_push_budgets;
  ${requestPushBudgetSchema}


  -- Beta links the session feed INNER-joins for featured-beta enrichment. Empty
  -- in tests (no featured beta), but the relation must exist so the query plans.
  DROP TABLE IF EXISTS "board_beta_links" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_beta_links" (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "link" text NOT NULL,
    "foreign_username" text,
    "angle" integer,
    "thumbnail" text,
    "is_listed" boolean,
    "created_at" text,
    "shortcode" text,
    "created_by_user_id" text,
    "tick_uuid" text,
    "board_id" bigint,
    "video_identity" text,
    -- Same key as prod (migration 0025); the Aurora shared sync upserts on it.
    CONSTRAINT "board_beta_links_board_type_climb_uuid_link_pk" PRIMARY KEY ("board_type", "climb_uuid", "link")
  );
  ALTER TABLE "board_beta_links"
    ADD CONSTRAINT "board_beta_links_tick_uuid_boardsesh_ticks_uuid_fk"
    FOREIGN KEY ("tick_uuid") REFERENCES "boardsesh_ticks"("uuid") ON DELETE SET NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS "board_beta_links_video_identity_unique" ON "board_beta_links" ("video_identity") WHERE "video_identity" IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS "board_beta_links_tick_uuid_unique" ON "board_beta_links" ("tick_uuid") WHERE "tick_uuid" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "board_beta_links_board_id_idx" ON "board_beta_links" ("board_id") WHERE "board_id" IS NOT NULL;

  -- Community moderation roles (admin / community_leader / tester), global or
  -- board-type-scoped. enrichBoard/enrichGym + requireBoardEditAccess /
  -- requireGymOwnerOrAdmin read these to authorize moderators editing catalog
  -- boards/gyms they don't own. role/board_type kept as plain text so the test
  -- schema doesn't need the production enum types.
  DROP TABLE IF EXISTS "community_roles" CASCADE;
  CREATE TABLE IF NOT EXISTS "community_roles" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "role" text NOT NULL,
    "board_type" text,
    "granted_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "community_roles_board_type_idx" ON "community_roles" ("board_type");

  -- Scoped key/value config (scope: global | board | climb). Holds the grade
  -- proposal thresholds and the gym_ operational settings, including
  -- gym_claim_auto_approve, which requestGymClaim reads to decide whether an
  -- unclaimed listing can be handed over without a human reviewing it.
  DROP TABLE IF EXISTS "community_settings" CASCADE;
  CREATE TABLE IF NOT EXISTS "community_settings" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "scope" text NOT NULL,
    "scope_key" text NOT NULL,
    "key" text NOT NULL,
    "value" text NOT NULL,
    "set_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "community_settings_scope_key_idx"
    ON "community_settings" ("scope", "scope_key", "key");

  -- Community proposals (grade / classic / benchmark / hide) plus their votes and
  -- the two resolved-status tables. Mirrors packages/db schema/app/proposals.ts;
  -- type/status stay plain text so the test schema needs no production enums.
  DROP TABLE IF EXISTS "climb_classic_status" CASCADE;
  DROP TABLE IF EXISTS "climb_community_status" CASCADE;
  DROP TABLE IF EXISTS "proposal_votes" CASCADE;
  DROP TABLE IF EXISTS "climb_proposals" CASCADE;

  CREATE TABLE IF NOT EXISTS "climb_proposals" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "climb_uuid" text NOT NULL,
    "board_type" text NOT NULL,
    "angle" integer,
    "proposer_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "type" text NOT NULL,
    "proposed_value" text NOT NULL,
    "current_value" text NOT NULL,
    "status" text NOT NULL DEFAULT 'open',
    "reason" text,
    "resolved_at" timestamp,
    "resolved_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "climb_proposals_climb_angle_type_idx" ON "climb_proposals" ("climb_uuid", "angle", "type");
  CREATE INDEX IF NOT EXISTS "climb_proposals_status_idx" ON "climb_proposals" ("status");
  CREATE INDEX IF NOT EXISTS "climb_proposals_proposer_idx" ON "climb_proposals" ("proposer_id");
  CREATE INDEX IF NOT EXISTS "climb_proposals_board_type_idx" ON "climb_proposals" ("board_type");
  CREATE INDEX IF NOT EXISTS "climb_proposals_created_at_idx" ON "climb_proposals" ("created_at");

  CREATE TABLE IF NOT EXISTS "proposal_votes" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "proposal_id" bigint NOT NULL REFERENCES "climb_proposals"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "value" integer NOT NULL,
    "weight" integer NOT NULL DEFAULT 1,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "proposal_vote_value_check" CHECK ("value" IN (1, -1))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "proposal_votes_unique_user_proposal" ON "proposal_votes" ("proposal_id", "user_id");
  CREATE INDEX IF NOT EXISTS "proposal_votes_proposal_idx" ON "proposal_votes" ("proposal_id");

  CREATE TABLE IF NOT EXISTS "climb_community_status" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "climb_uuid" text NOT NULL,
    "board_type" text NOT NULL,
    "angle" integer NOT NULL,
    "community_grade" text,
    "is_benchmark" boolean NOT NULL DEFAULT false,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "last_proposal_id" bigint REFERENCES "climb_proposals"("id") ON DELETE SET NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "climb_community_status_unique_idx"
    ON "climb_community_status" ("climb_uuid", "board_type", "angle");

  CREATE TABLE IF NOT EXISTS "climb_classic_status" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "climb_uuid" text NOT NULL,
    "board_type" text NOT NULL,
    "is_classic" boolean NOT NULL DEFAULT false,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "last_proposal_id" bigint REFERENCES "climb_proposals"("id") ON DELETE SET NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "climb_classic_status_unique_idx"
    ON "climb_classic_status" ("climb_uuid", "board_type");

  -- gym_members is created once, earlier (alongside the follow/member enrichment
  -- tables). The duplicate DROP+CREATE that used to sit here has been removed.

  DROP TABLE IF EXISTS "gym_follows" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_follows" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "gym_id" bigint NOT NULL REFERENCES "gyms"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "gym_follows_unique_gym_user" ON "gym_follows" ("gym_id", "user_id");

  -- Gym ownership claims (domain-verified or admin-reviewed). method/status are
  -- plain text here (prod uses enums); the resolvers only read the string value.
  DROP TABLE IF EXISTS "gym_claims" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_claims" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "gym_id" bigint NOT NULL REFERENCES "gyms"("id") ON DELETE CASCADE,
    "claimant_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "method" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "claim_email" text,
    "message" text,
    "token_hash" text,
    "expires_at" timestamp,
    "reviewed_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "gym_claims_gym_idx" ON "gym_claims" ("gym_id");
  CREATE INDEX IF NOT EXISTS "gym_claims_claimant_idx" ON "gym_claims" ("claimant_user_id");
  CREATE INDEX IF NOT EXISTS "gym_claims_status_idx" ON "gym_claims" ("status");
  CREATE UNIQUE INDEX IF NOT EXISTS "gym_claims_token_hash_idx" ON "gym_claims" ("token_hash") WHERE "token_hash" IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS "gym_claims_unique_pending" ON "gym_claims" ("gym_id", "claimant_user_id") WHERE "status" = 'pending';

  -- Distinguish actual claim-driven ownership transfers from approvals that
  -- merely close a current-owner claim. Missing rows are intentionally legacy.
  DROP TABLE IF EXISTS "gym_claim_ownership_decisions" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_claim_ownership_decisions" (
    "claim_id" bigint PRIMARY KEY NOT NULL REFERENCES "gym_claims"("id") ON DELETE CASCADE,
    "gym_uuid" text NOT NULL,
    "did_transfer" boolean NOT NULL,
    "decided_at" timestamp NOT NULL,
    "previous_owner_id" text
  );
  CREATE INDEX IF NOT EXISTS "gym_claim_ownership_decisions_transfer_history_idx"
    ON "gym_claim_ownership_decisions" ("gym_uuid", "decided_at") WHERE "did_transfer";

  -- Gym kiosks (smart-TV dashboards). layout holds the preset config (1–4 board
  -- slots + optional leaderboard rail); the resolver validates it with
  -- @boardsesh/kiosk's KioskLayoutSchema. Partial unique index keeps one live
  -- kiosk per (gym, slug) while freeing the slug on soft-delete.
  DROP TABLE IF EXISTS "gym_kiosks" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_kiosks" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "uuid" text NOT NULL UNIQUE,
    "gym_id" bigint NOT NULL REFERENCES "gyms"("id") ON DELETE CASCADE,
    "slug" text NOT NULL,
    "name" text NOT NULL,
    "layout" jsonb DEFAULT '{"version":1,"boards":[],"leaderboard":null}'::jsonb NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "deleted_at" timestamp
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "gym_kiosks_unique_gym_slug" ON "gym_kiosks" ("gym_id", "slug") WHERE "deleted_at" IS NULL;

  -- In-app feedback (bug reports + ratings) and its admin triage state. Mirrors
  -- packages/db/src/schema/app/feedback.ts. status/resolved_* + github_issue_*
  -- were added in migration 0183. status is plain text here (prod uses the
  -- app_feedback_status enum); the resolvers only read the string value.
  DROP TABLE IF EXISTS "app_feedback_messages";
  DROP TABLE IF EXISTS "app_feedback" CASCADE;
  CREATE TABLE IF NOT EXISTS "app_feedback" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "rating" integer,
    "comment" text,
    "platform" text NOT NULL,
    "app_version" text,
    "source" text NOT NULL,
    "board_name" text,
    "layout_id" integer,
    "size_id" integer,
    "set_ids" jsonb,
    "angle" integer,
    "contact_consent" boolean,
    "context" jsonb,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "status" text DEFAULT 'new' NOT NULL,
    "resolved_at" timestamp,
    "resolved_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    "github_issue_number" integer,
    "github_issue_url" text,
    "screenshot_keys" jsonb
  );
  CREATE INDEX IF NOT EXISTS "app_feedback_created_at_idx" ON "app_feedback" ("created_at");
  CREATE INDEX IF NOT EXISTS "app_feedback_user_idx" ON "app_feedback" ("user_id");
  CREATE INDEX IF NOT EXISTS "app_feedback_board_idx" ON "app_feedback" ("board_name");
  CREATE INDEX IF NOT EXISTS "app_feedback_status_idx" ON "app_feedback" ("status");
  ${feedbackConversationSchema}

  -- Crowdsourced-QA verdicts a tester filed on a PR preview. Mirrors
  -- packages/db/src/schema/app/qa-verdicts.ts (migration 0206; device_model/
  -- os_version added in 0215). verdict is plain text here (prod uses the
  -- qa_verdict_kind enum) with a CHECK; the resolvers only ever compare the
  -- string value.
  DROP TABLE IF EXISTS "qa_verdicts" CASCADE;
  CREATE TABLE IF NOT EXISTS "qa_verdicts" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "pr_number" integer NOT NULL,
    "branch" text NOT NULL,
    "head_sha" text,
    "head_committed_at" timestamp,
    "verdict" text NOT NULL CHECK ("verdict" IN ('approved', 'declined')),
    "by_tester" boolean DEFAULT true NOT NULL,
    "comment" text,
    "platform" text NOT NULL,
    "device_model" text,
    "os_version" text,
    "app_version" text,
    "update_id" text,
    "runtime_version" text,
    "release_context" jsonb,
    "bundle_created_at" timestamp,
    "screenshot_keys" jsonb,
    "github_comment_id" bigint,
    "github_comment_url" text,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "qa_verdicts_pr_created_idx" ON "qa_verdicts" ("pr_number", "created_at");
  CREATE INDEX IF NOT EXISTS "qa_verdicts_user_idx" ON "qa_verdicts" ("user_id");

  CREATE INDEX IF NOT EXISTS "gym_kiosks_gym_idx" ON "gym_kiosks" ("gym_id") WHERE "deleted_at" IS NULL;

  -- Hand-corrected hold outlines, overriding the traced geometry shard. Mirrors
  -- packages/db/src/schema/app/hold-outline-overrides.ts (migration 0207). kind
  -- is plain text here (prod uses the hold_outline_kind enum) with a CHECK, the
  -- same shape qa_verdicts.verdict takes above; the resolvers only ever compare
  -- the string value. The unique index is the upsert target, so it is not
  -- optional here.
  DROP TABLE IF EXISTS "hold_outline_overrides" CASCADE;
  CREATE TABLE IF NOT EXISTS "hold_outline_overrides" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "board_name" text NOT NULL,
    "layout_id" integer NOT NULL,
    "size_id" integer NOT NULL,
    "placement_id" integer NOT NULL,
    "kind" text NOT NULL DEFAULT 'silhouette' CHECK ("kind" IN ('silhouette', 'led_inner')),
    "outline" jsonb NOT NULL,
    "note" text,
    "author_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "hold_outline_overrides_placement_idx"
    ON "hold_outline_overrides" ("board_name", "layout_id", "size_id", "placement_id", "kind");
  CREATE INDEX IF NOT EXISTS "hold_outline_overrides_config_idx"
    ON "hold_outline_overrides" ("board_name", "layout_id", "size_id");

  -- Maps upstream location-provider source keys (kilter:..., tension:...) to the
  -- canonical gym. The duplicate-review candidate query reads provider prefixes
  -- from here, the merge re-points aliases, and the orphan audit flags gyms with
  -- no source row.
  DROP TABLE IF EXISTS "location_sync_gym_sources" CASCADE;
  CREATE TABLE IF NOT EXISTS "location_sync_gym_sources" (
    "source_key" text PRIMARY KEY NOT NULL,
    "gym_id" bigint NOT NULL REFERENCES "gyms"("id") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    -- When this gym's walls were last read from Aurora's authenticated per-gym
    -- endpoint. NULL means never read; the crawl queues those first.
    "walls_crawled_at" timestamp
  );
  CREATE INDEX IF NOT EXISTS "location_sync_gym_sources_gym_idx" ON "location_sync_gym_sources" ("gym_id");

  -- Audit trail for the /admin/gym-duplicates review queue. entity_type is not
  -- involved here; action is a plain text column (prod uses a gym_merge_audit_action
  -- enum) with a CHECK — string-equality is all the queue does with it.
  DROP TABLE IF EXISTS "gym_merge_audit" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_merge_audit" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "action" text NOT NULL,
    "canonical_gym_id" bigint REFERENCES "gyms"("id") ON DELETE SET NULL,
    "duplicate_gym_id" bigint REFERENCES "gyms"("id") ON DELETE SET NULL,
    "cluster_signature" text NOT NULL,
    "moved_counts" jsonb,
    "moved_rows" jsonb,
    "warnings" jsonb,
    "performed_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "gym_merge_audit_action_check" CHECK (action IN ('merged', 'dismissed'))
  );
  CREATE INDEX IF NOT EXISTS "gym_merge_audit_signature_action_idx" ON "gym_merge_audit" ("cluster_signature", "action");
  CREATE INDEX IF NOT EXISTS "gym_merge_audit_canonical_idx" ON "gym_merge_audit" ("canonical_gym_id");

  -- Durable audit for the global-admin location-sync unfreeze action. Production
  -- uses a Postgres enum; text + CHECK keeps the backend test schema portable.
  DROP TABLE IF EXISTS "location_sync_unfreeze_audit" CASCADE;
  CREATE TABLE IF NOT EXISTS "location_sync_unfreeze_audit" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "entity_type" text NOT NULL,
    "entity_uuid" text NOT NULL,
    "previous_sync_frozen_at" timestamp NOT NULL,
    "previous_deleted_at" timestamp,
    "previous_owner_id" text NOT NULL,
    "reason" text NOT NULL,
    "performed_by" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "location_sync_unfreeze_audit_entity_type_check" CHECK (entity_type IN ('gym', 'board'))
  );
  CREATE INDEX IF NOT EXISTS "location_sync_unfreeze_audit_entity_history_idx"
    ON "location_sync_unfreeze_audit" ("entity_type", "entity_uuid", "created_at");
  CREATE INDEX IF NOT EXISTS "location_sync_unfreeze_audit_performed_by_idx"
    ON "location_sync_unfreeze_audit" ("performed_by");

  -- Durable audit for the global-admin gym ownership handover (migration 0201).
  -- No foreign keys anywhere: the record must outlive the gym and both accounts.
  DROP TABLE IF EXISTS "gym_owner_reassignments" CASCADE;
  CREATE TABLE IF NOT EXISTS "gym_owner_reassignments" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "gym_uuid" text NOT NULL,
    "previous_owner_id" text NOT NULL,
    "new_owner_id" text NOT NULL,
    "sync_frozen_at_before" timestamp,
    "sync_frozen_at_after" timestamp,
    "reason" text NOT NULL,
    "performed_by" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "gym_owner_reassignments_gym_history_idx"
    ON "gym_owner_reassignments" ("gym_uuid", "created_at");
  CREATE INDEX IF NOT EXISTS "gym_owner_reassignments_performed_by_idx"
    ON "gym_owner_reassignments" ("performed_by");

  -- The directory report tables (below) use board_moderation_actor_role, so
  -- they go before the type does on a reapplied fixture.
  DROP TABLE IF EXISTS "directory_notification_context" CASCADE;

  -- Staff and admin actions on boards (migration 0333), straight from the
  -- generated migration. Dropped first so a reapplied fixture starts clean.
  DROP TABLE IF EXISTS "board_moderation_events" CASCADE;
  DROP TYPE IF EXISTS board_moderation_action;
  DROP TYPE IF EXISTS board_moderation_actor_role;
  ${boardModerationEventsSchema}

  -- Directory reports (migration 0334), straight from the generated migration.
  DROP TABLE IF EXISTS "directory_notification_context" CASCADE;
  DROP TABLE IF EXISTS "directory_report_reporters" CASCADE;
  DROP TABLE IF EXISTS "directory_reports" CASCADE;
  DROP TABLE IF EXISTS "admin_daily_digests" CASCADE;
  DROP TYPE IF EXISTS directory_report_reason;
  DROP TYPE IF EXISTS directory_report_recipient;
  DROP TYPE IF EXISTS directory_report_resolver_role;
  DROP TYPE IF EXISTS directory_report_status;
  DROP TYPE IF EXISTS directory_report_target_kind;
  ${directoryReportsSchema}

  -- Suggested setups (migration 0341): enum values, the reporter's suggestion,
  -- the notice's link to the setup change and the per-climber index on
  -- board_moderation_events. The tables and types above are dropped and made
  -- again first, so a reapplied fixture adds them once.
  ${boardSetupSuggestionsSchema}

  -- Board followers (enrichBoard counts these per board).
  DROP TABLE IF EXISTS "board_follows" CASCADE;
  CREATE TABLE IF NOT EXISTS "board_follows" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_uuid" text NOT NULL REFERENCES "user_boards"("uuid") ON DELETE CASCADE,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "board_follows_unique_user_board" ON "board_follows" ("user_id", "board_uuid");

  -- Per-(user, board) interaction state: last opened, and the pin. Drives the
  -- "Your boards" ordering in myBoards.
  DROP TABLE IF EXISTS "user_board_activity" CASCADE;
  CREATE TABLE IF NOT EXISTS "user_board_activity" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_uuid" text NOT NULL REFERENCES "user_boards"("uuid") ON DELETE CASCADE,
    "last_used_at" timestamp,
    "pinned_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "user_board_activity_unique_user_board" ON "user_board_activity" ("user_id", "board_uuid");
  CREATE INDEX IF NOT EXISTS "user_board_activity_user_idx" ON "user_board_activity" ("user_id");
  CREATE INDEX IF NOT EXISTS "user_board_activity_board_uuid_idx" ON "user_board_activity" ("board_uuid");

  CREATE UNIQUE INDEX IF NOT EXISTS "unique_user_favorite" ON "user_favorites" ("user_id", "board_name", "climb_uuid", "angle");

  DROP TABLE IF EXISTS "sync_deletions" CASCADE;
  CREATE TABLE IF NOT EXISTS "sync_deletions" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "table_name" text NOT NULL,
    "record_id" text NOT NULL,
    "user_id" text,
    "deleted_at" timestamp DEFAULT now() NOT NULL
  );

  -- Mirrors packages/db schema/app/sync-daemon-leases.ts (migration 0187).
  -- Best-effort single-active-instance lease for the sync daemons.
  DROP TABLE IF EXISTS "sync_daemon_leases" CASCADE;
  CREATE TABLE IF NOT EXISTS "sync_daemon_leases" (
    "daemon_name" text PRIMARY KEY NOT NULL,
    "holder_id" text NOT NULL,
    "acquired_at" timestamp DEFAULT now() NOT NULL,
    "heartbeat_at" timestamp DEFAULT now() NOT NULL,
    "hostname" text
  );

  -- Mirrors packages/db schema/app/cnc-packs.ts (migrations 0216 + 0218). The
  -- order row IS the generation queue, so the claim tests need the real enum
  -- types and the (status, queued_at) index they scan. The four preview_*
  -- values are appended, exactly as 0218's ALTER TYPE ... ADD VALUE leaves them.
  -- Dropped and recreated rather than guarded with a duplicate_object handler.
  -- The guarded form silently keeps whatever enum a previous run left behind,
  -- so adding a value to the schema (0218's four preview_* statuses) would fail
  -- every insert on a worker database that already had the old type. The tables
  -- that use it go first so the type has no dependants.
  DROP TABLE IF EXISTS "cnc_art_assets" CASCADE;
  DROP TABLE IF EXISTS "cnc_stripe_events" CASCADE;
  DROP TABLE IF EXISTS "cnc_orders" CASCADE;
  DROP TYPE IF EXISTS cnc_order_status;
  DROP TYPE IF EXISTS cnc_licence_tier;

  CREATE TYPE cnc_order_status AS ENUM ('pending_payment', 'queued', 'generating', 'ready', 'failed', 'cancelled', 'refunded', 'preview_queued', 'preview_generating', 'preview_ready', 'preview_failed');
  CREATE TYPE cnc_licence_tier AS ENUM ('personal', 'commercial_single');
  CREATE TABLE IF NOT EXISTS "cnc_orders" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "licence_id" text NOT NULL,
    "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "tier" cnc_licence_tier,
    "status" cnc_order_status NOT NULL,
    "board_name" text NOT NULL,
    "layout_id" integer NOT NULL,
    "size_id" integer NOT NULL,
    "set_ids" text NOT NULL,
    "options" jsonb NOT NULL,
    "artwork" jsonb,
    "catalog_version" text NOT NULL,
    "config_hash" text,
    "generation_run_id" uuid,
    "notification_generation" integer DEFAULT 0 NOT NULL,
    "notification_status" text,
    "notification_claim_token" uuid,
    "notification_claimed_at" timestamptz,
    "licensee_name" text,
    "licensee_email" text,
    "customer_site_name" text,
    "licence_accepted_at" timestamp,
    "currency" text,
    "amount_cents" integer,
    "stripe_checkout_session_id" text,
    "stripe_payment_intent_id" text,
    "paid_at" timestamp,
    "refunded_at" timestamp,
    "queued_at" timestamp,
    "claimed_at" timestamp,
    "heartbeat_at" timestamp,
    "worker_id" text,
    "claim_token" text,
    "attempts" integer DEFAULT 0 NOT NULL,
    "last_error" text,
    "generation" integer DEFAULT 1 NOT NULL,
    "generated_at" timestamp,
    "zip_key" text,
    "zip_size_bytes" bigint,
    "zip_sha256" text,
    "fingerprint_manifest" jsonb,
    "preview_zip_key" text,
    "preview_zip_size_bytes" bigint,
    "preview_generated_at" timestamp,
    "preview_keys" jsonb,
    "previews_generated" integer DEFAULT 0 NOT NULL,
    "download_count" integer DEFAULT 0 NOT NULL,
    "last_downloaded_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "cnc_orders_licence_id_unique" ON "cnc_orders" ("licence_id");
  CREATE UNIQUE INDEX IF NOT EXISTS "cnc_orders_stripe_checkout_session_unique" ON "cnc_orders" ("stripe_checkout_session_id");
  CREATE INDEX IF NOT EXISTS "cnc_orders_stripe_payment_intent_idx" ON "cnc_orders" ("stripe_payment_intent_id");
  CREATE INDEX IF NOT EXISTS "cnc_orders_user_created_idx" ON "cnc_orders" ("user_id", "created_at" DESC NULLS LAST);
  CREATE INDEX IF NOT EXISTS "cnc_orders_status_queued_idx" ON "cnc_orders" ("status", "queued_at");
  CREATE INDEX IF NOT EXISTS "cnc_orders_user_config_hash_idx" ON "cnc_orders" ("user_id", "config_hash");

  CREATE TABLE IF NOT EXISTS "cnc_computations" (
    "id" uuid PRIMARY KEY,
    "owner_id" text REFERENCES "users"("id") ON DELETE CASCADE,
    "operation" text NOT NULL,
    "request_hash" text NOT NULL,
    "generator_sha" text NOT NULL,
    "request" jsonb NOT NULL,
    "asset_keys" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "run_id" uuid NOT NULL,
    "status" text DEFAULT 'queued' NOT NULL,
    "result" jsonb,
    "error_code" text,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "expires_at" timestamptz NOT NULL
  );

  CREATE TABLE IF NOT EXISTS "cnc_stripe_events" (
    "id" text PRIMARY KEY NOT NULL,
    "type" text NOT NULL,
    "order_id" bigint REFERENCES "cnc_orders"("id") ON DELETE SET NULL,
    "received_at" timestamp DEFAULT now() NOT NULL,
    "processed_at" timestamp
  );

  -- Mirrors migration 0217. user_id CASCADEs (an upload is the buyer's own
  -- file) while order_id is SET NULL (losing an order must not delete the
  -- file it named); the art-asset tests turn on exactly that asymmetry.
  CREATE TABLE IF NOT EXISTS "cnc_art_assets" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "key" text NOT NULL,
    "mime" text NOT NULL,
    "size_bytes" integer NOT NULL,
    "width_px" integer,
    "height_px" integer,
    "sha256" text NOT NULL,
    "order_id" bigint REFERENCES "cnc_orders"("id") ON DELETE SET NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "cnc_art_assets_key_unique" ON "cnc_art_assets" ("key");
  CREATE INDEX IF NOT EXISTS "cnc_art_assets_user_created_idx" ON "cnc_art_assets" ("user_id", "created_at" DESC NULLS LAST);
  CREATE INDEX IF NOT EXISTS "cnc_art_assets_order_idx" ON "cnc_art_assets" ("order_id");

  -- Mirrors 0146: sync cursor indexes lead with board_type; deleted_at serves
  -- the daily prune's DELETE WHERE deleted_at < cutoff.
  CREATE INDEX IF NOT EXISTS "sync_deletions_deleted_at_idx" ON "sync_deletions" ("deleted_at");
  CREATE INDEX IF NOT EXISTS "board_climbs_sync_cursor_idx" ON "board_climbs" ("board_type", "updated_at", "sync_seq");
  CREATE INDEX IF NOT EXISTS "board_climb_stats_sync_cursor_idx" ON "board_climb_stats" ("board_type", "updated_at", "sync_seq");
  CREATE INDEX IF NOT EXISTS "board_climb_grades_sync_cursor_idx" ON "board_climb_grades" ("board_type", "computed_at", "sync_seq");

  CREATE OR REPLACE FUNCTION log_deletion_playlists() RETURNS TRIGGER AS $$
  DECLARE
    owner_id text;
  BEGIN
    SELECT po.user_id INTO owner_id
    FROM playlist_ownership po
    WHERE po.playlist_id = OLD.id AND po.role = 'owner'
    LIMIT 1;
    -- Mirrors 0147: an orphaned playlist must not emit a user_id=NULL
    -- (global) tombstone.
    IF owner_id IS NULL THEN
      RETURN OLD;
    END IF;
    INSERT INTO sync_deletions (table_name, record_id, user_id)
    VALUES (TG_TABLE_NAME, OLD.uuid, owner_id);
    RETURN OLD;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_playlists_delete ON playlists;
  CREATE TRIGGER trg_playlists_delete BEFORE DELETE ON playlists
    FOR EACH ROW EXECUTE FUNCTION log_deletion_playlists();

  CREATE OR REPLACE FUNCTION log_deletion_playlist_climbs() RETURNS TRIGGER AS $$
  DECLARE
    v_playlist_uuid text;
    owner_id text;
  BEGIN
    SELECT p.uuid INTO v_playlist_uuid
    FROM playlists p
    WHERE p.id = OLD.playlist_id
    LIMIT 1;
    IF v_playlist_uuid IS NULL THEN
      RETURN OLD;
    END IF;
    SELECT po.user_id INTO owner_id
    FROM playlist_ownership po
    WHERE po.playlist_id = OLD.playlist_id AND po.role = 'owner'
    LIMIT 1;
    -- Mirrors 0146: an orphaned playlist_ownership must not emit a
    -- user_id=NULL (global) tombstone.
    IF owner_id IS NULL THEN
      RETURN OLD;
    END IF;
    INSERT INTO sync_deletions (table_name, record_id, user_id)
    VALUES (TG_TABLE_NAME, v_playlist_uuid || ':' || OLD.climb_uuid, owner_id);
    RETURN OLD;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_playlist_climbs_delete ON playlist_climbs;
  CREATE TRIGGER trg_playlist_climbs_delete AFTER DELETE ON playlist_climbs
    FOR EACH ROW EXECUTE FUNCTION log_deletion_playlist_climbs();

  CREATE OR REPLACE FUNCTION log_deletion_favorites() RETURNS TRIGGER AS $$
  BEGIN
    INSERT INTO sync_deletions (table_name, record_id, user_id)
    VALUES (TG_TABLE_NAME, OLD.board_name || ':' || OLD.climb_uuid || ':' || OLD.angle::text, OLD.user_id);
    RETURN OLD;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_favorites_delete ON user_favorites;
  CREATE TRIGGER trg_favorites_delete AFTER DELETE ON user_favorites
    FOR EACH ROW EXECUTE FUNCTION log_deletion_favorites();

  CREATE OR REPLACE FUNCTION log_deletion_board_climb_stats() RETURNS TRIGGER AS $$
  DECLARE
    draft_owner text;
  BEGIN
    -- Mirrors 0144: see log_deletion_board_climbs.
    IF current_setting('boardsesh.suppress_sync_tombstones', true) = 'on' THEN
      RETURN OLD;
    END IF;
    -- Mirrors 0280 (#6150): a draft's stats tombstone is scoped to its setter.
    SELECT bc.user_id INTO draft_owner
    FROM board_climbs bc
    WHERE bc.board_type = OLD.board_type AND bc.uuid = OLD.climb_uuid AND bc.is_draft IS TRUE;
    INSERT INTO sync_deletions (table_name, record_id, user_id)
    VALUES (TG_TABLE_NAME, OLD.board_type || ':' || OLD.climb_uuid || ':' || OLD.angle::text, draft_owner);
    RETURN OLD;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_board_climb_stats_delete ON board_climb_stats;
  CREATE TRIGGER trg_board_climb_stats_delete AFTER DELETE ON board_climb_stats
    FOR EACH ROW EXECUTE FUNCTION log_deletion_board_climb_stats();

  CREATE OR REPLACE FUNCTION log_deletion_ticks() RETURNS TRIGGER AS $$
  BEGIN
    INSERT INTO sync_deletions (table_name, record_id, user_id)
    VALUES (TG_TABLE_NAME, OLD.uuid, OLD.user_id);
    RETURN OLD;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_ticks_delete ON boardsesh_ticks;
  CREATE TRIGGER trg_ticks_delete AFTER DELETE ON boardsesh_ticks
    FOR EACH ROW EXECUTE FUNCTION log_deletion_ticks();

  CREATE OR REPLACE FUNCTION log_deletion_board_climbs() RETURNS TRIGGER AS $$
  BEGIN
    -- Mirrors 0144: bulk board re-imports set this transaction-local GUC so
    -- delete-then-recreate cycles don't tombstone the whole board.
    IF current_setting('boardsesh.suppress_sync_tombstones', true) = 'on' THEN
      RETURN OLD;
    END IF;
    -- Mirrors 0280 (#6150): a draft reaches only its setter, so its tombstone
    -- is scoped to them. Published and ownerless climbs stay NULL-scoped.
    INSERT INTO sync_deletions (table_name, record_id, user_id)
    VALUES (TG_TABLE_NAME, OLD.uuid, CASE WHEN OLD.is_draft IS TRUE THEN OLD.user_id ELSE NULL END);
    RETURN OLD;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_board_climbs_delete ON board_climbs;
  CREATE TRIGGER trg_board_climbs_delete AFTER DELETE ON board_climbs
    FOR EACH ROW EXECUTE FUNCTION log_deletion_board_climbs();

  -- Sync-field maintenance on UPDATE, mirroring 0144 + the later WHEN guards:
  -- internal-only (synced/sync_error) and no-op writes must not advance the
  -- sync cursors, and bookkeeping-only tick writes must not bump updated_at.
  CREATE OR REPLACE FUNCTION set_board_climbs_sync_fields() RETURNS TRIGGER AS $$
  BEGIN
    NEW.updated_at = NOW();
    NEW.sync_seq = nextval('board_climbs_sync_seq_seq');
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_board_climbs_set_sync_fields ON board_climbs;
  CREATE TRIGGER trg_board_climbs_set_sync_fields BEFORE UPDATE ON board_climbs
    FOR EACH ROW
    WHEN ((to_jsonb(OLD) - ARRAY['synced','sync_error','updated_at','sync_seq'])
          IS DISTINCT FROM
          (to_jsonb(NEW) - ARRAY['synced','sync_error','updated_at','sync_seq']))
    EXECUTE FUNCTION set_board_climbs_sync_fields();

  CREATE OR REPLACE FUNCTION set_board_climb_stats_sync_fields() RETURNS TRIGGER AS $$
  BEGIN
    NEW.updated_at = NOW();
    NEW.sync_seq = nextval('board_climb_stats_sync_seq_seq');
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_board_climb_stats_set_sync_fields ON board_climb_stats;
  CREATE TRIGGER trg_board_climb_stats_set_sync_fields BEFORE UPDATE ON board_climb_stats
    FOR EACH ROW
    WHEN (ROW(
            OLD.board_type,
            OLD.climb_uuid,
            OLD.angle,
            OLD.display_difficulty,
            OLD.benchmark_difficulty,
            OLD.ascensionist_count,
            OLD.difficulty_average,
            OLD.quality_average,
            OLD.fa_username,
            OLD.fa_at
          ) IS DISTINCT FROM ROW(
            NEW.board_type,
            NEW.climb_uuid,
            NEW.angle,
            NEW.display_difficulty,
            NEW.benchmark_difficulty,
            NEW.ascensionist_count,
            NEW.difficulty_average,
            NEW.quality_average,
            NEW.fa_username,
            NEW.fa_at
          ))
    EXECUTE FUNCTION set_board_climb_stats_sync_fields();

  -- ============================================
  -- Spray walls (SW-04 #5437, read by SW-05 #5438)
  -- ============================================
  -- Mirrors packages/db/src/schema/app/spray-walls.ts. The FKs BETWEEN the spray
  -- tables and onto user_boards are real, because the resolver behaviour under
  -- test depends on them: removed_version_id is ON DELETE RESTRICT precisely so
  -- deleting a version cannot resurrect the holds it removed, and
  -- spray_walls.board_uuid is ON DELETE RESTRICT because a wall is only ever
  -- soft-deleted.
  --
  -- Dropped first: worker databases are reused across runs, so a bare
  -- CREATE ... IF NOT EXISTS would leave a previous shape in place and any change
  -- here would never land.
  DROP TABLE IF EXISTS "spray_wall_reports" CASCADE;
  DROP TABLE IF EXISTS "spray_climb_lineage" CASCADE;
  DROP TABLE IF EXISTS "spray_wall_holds" CASCADE;
  DROP TABLE IF EXISTS "spray_wall_versions" CASCADE;
  DROP TABLE IF EXISTS "spray_walls" CASCADE;

  DO $$ BEGIN
    CREATE TYPE spray_wall_version_status AS ENUM ('draft', 'published', 'superseded');
  EXCEPTION WHEN duplicate_object THEN null; END $$;

  DO $$ BEGIN
    CREATE TYPE spray_hold_source AS ENUM ('manual', 'auto');
  EXCEPTION WHEN duplicate_object THEN null; END $$;

  DO $$ BEGIN
    CREATE TYPE spray_climb_edit_policy AS ENUM ('setter', 'collaborators');
  EXCEPTION WHEN duplicate_object THEN null; END $$;

  -- ONE sequence value is BOTH a layout id and a size id; the other hands out a
  -- number that is BOTH a board_holes id and a board_placements id. Both stop at
  -- int4 max, because every catalogue id column they feed is an integer: a default
  -- bigint sequence would hand out a value those columns cannot store, and the
  -- failure would land on a climber creating a wall instead of at the draw.
  CREATE SEQUENCE IF NOT EXISTS "spray_wall_catalog_id_seq" START WITH 1 INCREMENT BY 1 MAXVALUE 2147483647;
  CREATE SEQUENCE IF NOT EXISTS "spray_hold_catalog_id_seq" START WITH 1 INCREMENT BY 1 MAXVALUE 2147483647;

  CREATE TABLE IF NOT EXISTS "spray_walls" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "board_uuid" text NOT NULL UNIQUE REFERENCES "user_boards"("uuid") ON DELETE RESTRICT,
    "layout_id" integer NOT NULL UNIQUE,
    "reference_width" integer,
    "reference_height" integer,
    "current_version_id" bigint,
    "hold_count" integer DEFAULT 0 NOT NULL,
    -- The key of this wall's photo copy in the PUBLIC media bucket, non-null
    -- exactly while the wall is public (migration 0229, SW-14).
    "public_photo_key" text,
    -- The visibility asked for at creation, applied and nulled by the first
    -- publish (migration 0240, #5513). Both NULL = nothing pending.
    "pending_is_public" boolean,
    "pending_is_unlisted" boolean,
    -- The wall's stored default look, { mode, boardsesh }, or NULL for "no wall
    -- default" (migration 0249).
    "render_settings" jsonb,
    "climb_edit_policy" spray_climb_edit_policy DEFAULT 'setter' NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "deleted_at" timestamp,
    -- SW-17 moderation: a hidden wall reads exactly like a private one for
    -- everybody but its owner. Independent of deleted_at; both can be set.
    "hidden_at" timestamp,
    "hidden_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    -- SW-17 retention: when the purge swept this wall's storage prefix. Explicit
    -- state, because a purged wall's row is never deleted and a wall can own
    -- objects no version row names (an abandoned wizard upload).
    "photos_purged_at" timestamp,
    -- Archive and reset (migration 0258): when a reset clone's first publish
    -- replaced this wall, and the wall a clone was made from.
    "archived_at" timestamp,
    "reset_from_wall_id" bigint REFERENCES "spray_walls"("id") ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS "spray_wall_versions" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "wall_id" bigint NOT NULL REFERENCES "spray_walls"("id") ON DELETE CASCADE,
    "version_number" integer NOT NULL,
    "status" spray_wall_version_status DEFAULT 'draft' NOT NULL,
    "photo_key" text,
    "photo_width" integer,
    "photo_height" integer,
    "anchors" jsonb,
    "homography" jsonb,
    "notes" text,
    "is_full_reset" boolean DEFAULT false NOT NULL,
    "art" jsonb,
    "created_by" text REFERENCES "users"("id") ON DELETE SET NULL,
    "published_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "spray_wall_versions_wall_version_idx"
    ON "spray_wall_versions" ("wall_id", "version_number");

  -- Added after both tables exist: the FK is circular (a wall points at its
  -- published version, a version belongs to a wall).
  ALTER TABLE "spray_walls"
    ADD CONSTRAINT "spray_walls_current_version_id_spray_wall_versions_id_fk"
    FOREIGN KEY ("current_version_id") REFERENCES "spray_wall_versions"("id") ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS "spray_walls_current_version_idx" ON "spray_walls" ("current_version_id");
  -- SW-17: the retention purge's candidate read — the oldest soft-deleted walls
  -- that still have a photo. Partial, because deleted_at IS NULL is almost the
  -- whole table.
  CREATE INDEX IF NOT EXISTS "spray_walls_deleted_at_idx"
    ON "spray_walls" ("deleted_at") WHERE "deleted_at" IS NOT NULL AND "photos_purged_at" IS NULL;
  CREATE INDEX IF NOT EXISTS "spray_walls_reset_from_wall_idx"
    ON "spray_walls" ("reset_from_wall_id") WHERE "reset_from_wall_id" IS NOT NULL;

  CREATE TABLE IF NOT EXISTS "spray_wall_holds" (
    "wall_id" bigint NOT NULL REFERENCES "spray_walls"("id") ON DELETE CASCADE,
    "hold_id" integer NOT NULL,
    "cx" integer NOT NULL,
    "cy" integer NOT NULL,
    "r" integer NOT NULL,
    "outline" jsonb,
    "installed_version_id" bigint NOT NULL REFERENCES "spray_wall_versions"("id") ON DELETE CASCADE,
    "removed_version_id" bigint REFERENCES "spray_wall_versions"("id") ON DELETE RESTRICT,
    "moved_from_hold_id" integer,
    "is_refinement" boolean DEFAULT false NOT NULL,
    "source" spray_hold_source DEFAULT 'manual' NOT NULL,
    "confidence" real,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("wall_id", "hold_id")
  );
  CREATE INDEX IF NOT EXISTS "spray_wall_holds_alive_idx"
    ON "spray_wall_holds" ("wall_id", "removed_version_id");
  -- Remix walks the other way — "what replaced the hold this climb lost?" — and
  -- almost every row has no predecessor, so the index is partial.
  CREATE INDEX IF NOT EXISTS "spray_wall_holds_moved_from_idx"
    ON "spray_wall_holds" ("moved_from_hold_id") WHERE "moved_from_hold_id" IS NOT NULL;

  CREATE TABLE IF NOT EXISTS "spray_climb_lineage" (
    "child_uuid" text PRIMARY KEY NOT NULL,
    "parent_uuid" text NOT NULL,
    -- RESTRICT, like the removal FK above: cascading here would delete the
    -- lineage row a remix's screen shows when the version it was rebuilt on went
    -- away, silently orphaning the child from its parent.
    "wall_version_id" bigint NOT NULL REFERENCES "spray_wall_versions"("id") ON DELETE RESTRICT,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "spray_climb_lineage_child_fk" FOREIGN KEY ("child_uuid")
      REFERENCES "board_climbs"("uuid") ON DELETE CASCADE ON UPDATE CASCADE
  );
  CREATE INDEX IF NOT EXISTS "spray_climb_lineage_parent_idx" ON "spray_climb_lineage" ("parent_uuid");

  DO $$ BEGIN
    CREATE TYPE spray_wall_report_reason AS ENUM ('inappropriate', 'not_a_wall', 'personal_info', 'other');
  EXCEPTION WHEN duplicate_object THEN null; END $$;

  -- SW-17: the report queue. Deliberately not the climb-proposal vote machinery —
  -- a wall photograph is somebody's home and the question has one right answer, so
  -- the outcome is an admin reading a list, not a weighted threshold.
  CREATE TABLE IF NOT EXISTS "spray_wall_reports" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "wall_id" bigint NOT NULL REFERENCES "spray_walls"("id") ON DELETE CASCADE,
    "reporter_id" text REFERENCES "users"("id") ON DELETE SET NULL,
    "reason" spray_wall_report_reason NOT NULL,
    "release_context" jsonb,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "reviewed_at" timestamp,
    "reviewed_by" text REFERENCES "users"("id") ON DELETE SET NULL
  );
  -- One report per climber per wall: a second reportSprayWall is an idempotent
  -- no-op, and this index is what makes it one.
  CREATE UNIQUE INDEX IF NOT EXISTS "spray_wall_reports_wall_reporter_idx"
    ON "spray_wall_reports" ("wall_id", "reporter_id") WHERE "reporter_id" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "spray_wall_reports_pending_idx"
    ON "spray_wall_reports" ("created_at") WHERE "reviewed_at" IS NULL;

  CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
  BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_boardsesh_ticks_set_updated_at ON boardsesh_ticks;
  CREATE TRIGGER trg_boardsesh_ticks_set_updated_at BEFORE UPDATE ON boardsesh_ticks
    FOR EACH ROW
    WHEN ((to_jsonb(OLD) - ARRAY['id','board_id','updated_at',
            'aurora_type','aurora_id','aurora_synced_at','aurora_sync_error',
            'kilter_type','kilter_id','kilter_synced_at','kilter_sync_error'])
          IS DISTINCT FROM
          (to_jsonb(NEW) - ARRAY['id','board_id','updated_at',
            'aurora_type','aurora_id','aurora_synced_at','aurora_sync_error',
            'kilter_type','kilter_id','kilter_synced_at','kilter_sync_error']))
    EXECUTE FUNCTION set_updated_at();

  DROP TABLE IF EXISTS spray_wall_detections;
  DROP TYPE IF EXISTS spray_detection_status;
  ${detectionSchema}
  DROP TABLE IF EXISTS spray_wall_training_reviews;
  DROP TYPE IF EXISTS spray_hold_auto_review;
  DROP TYPE IF EXISTS spray_training_review_status;
  DROP TYPE IF EXISTS spray_training_reject_reason;
  ${sprayTrainingSchema}
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  DROP TABLE IF EXISTS places, place_imports;
  ${placesSchema}
  DROP TABLE IF EXISTS board_climb_neighbors, board_climb_neighbor_runs, board_climb_neighbor_group_runs;
  ${climbNeighborsSchema}
  ${climbNeighborResumableBuildsSchema}
  DROP TABLE IF EXISTS board_climb_popularity, board_climb_popularity_runs;
  ${climbPopularitySchema}
  DROP TABLE IF EXISTS playlist_grade_summaries;
  ${playlistGradeSummariesSchema}
  DROP TABLE IF EXISTS playlist_layout_summaries;
  ${playlistLayoutSummariesSchema}

  CREATE UNIQUE INDEX IF NOT EXISTS "playlists_generated_recommendation_idx" ON "playlists" ("generated_recommendation");

  -- The batch jobs' tables (refresh-recommendations, refresh-hold-features,
  -- refresh-climb-grades), as migrations 0034-0036, 0117, 0148, 0174 and 0175
  -- leave them.
  CREATE TABLE IF NOT EXISTS "board_setter_stats" (
    "board_type" text NOT NULL,
    "setter_username" text NOT NULL,
    "climb_count" integer DEFAULT 0 NOT NULL,
    "total_ascents" bigint DEFAULT 0 NOT NULL,
    "avg_ascents_per_climb" double precision DEFAULT 0 NOT NULL,
    "avg_quality" double precision,
    "setter_score" double precision DEFAULT 0 NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("board_type", "setter_username")
  );
  CREATE TABLE IF NOT EXISTS "board_climb_send_stats" (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "send_count_30d" integer DEFAULT 0 NOT NULL,
    "sender_count_30d" integer DEFAULT 0 NOT NULL,
    "send_count_90d" integer DEFAULT 0 NOT NULL,
    "last_sent_at" timestamp,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("board_type", "climb_uuid")
  );
  CREATE TABLE IF NOT EXISTS "board_grade_coefficients" (
    "coeff_version" text NOT NULL,
    "kind" text NOT NULL,
    "key" text NOT NULL,
    "payload" jsonb NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("coeff_version", "kind", "key")
  );
  CREATE TABLE IF NOT EXISTS "board_hold_features" (
    "board_type" text NOT NULL,
    "placement_id" integer NOT NULL,
    "layout_id" integer,
    "hole_id" integer,
    "set_id" integer,
    "x" integer,
    "y" integer,
    "norm_x" double precision,
    "norm_y" double precision,
    "edge_dist" double precision,
    "neighbor_dist" double precision,
    "is_kickboard" boolean DEFAULT false NOT NULL,
    "hand_difficulty" double precision,
    "foot_difficulty" double precision,
    "hand_sample_count" integer DEFAULT 0 NOT NULL,
    "foot_sample_count" integer DEFAULT 0 NOT NULL,
    "pull_direction" integer,
    "coarse_type" text,
    "feature_version" text NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("board_type", "placement_id")
  );
  CREATE TABLE IF NOT EXISTS "board_climb_embeddings" (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "angle" integer NOT NULL,
    "content_prior" double precision,
    "content_sd" double precision,
    "embedding" real[],
    "model_version" text NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "sync_seq" bigserial NOT NULL,
    PRIMARY KEY ("board_type", "climb_uuid", "angle")
  );
  -- Migration 0176. Only written by the offline similarity loader; deleteClimb
  -- (#5960) clears a deleted climb's rows.
  CREATE TABLE IF NOT EXISTS "board_climb_similar" (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "angle" integer NOT NULL,
    "neighbor_uuid" text NOT NULL,
    "score" real NOT NULL,
    "rank" integer NOT NULL,
    "model_version" text NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("board_type", "climb_uuid", "angle", "neighbor_uuid")
  );
  DO $$ BEGIN
    CREATE TYPE "hold_type" AS ENUM ('jug', 'sloper', 'pinch', 'crimp', 'pocket');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  CREATE TABLE IF NOT EXISTS "user_hold_classifications" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
    "board_type" text NOT NULL,
    "layout_id" integer NOT NULL,
    "size_id" integer NOT NULL,
    "hold_id" integer NOT NULL,
    "hold_type" "hold_type",
    "hand_rating" integer,
    "foot_rating" integer,
    "pull_direction" integer,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "user_hold_classifications_unique_idx"
    ON "user_hold_classifications" ("user_id", "board_type", "layout_id", "size_id", "hold_id");
  DROP TABLE IF EXISTS provider_sync_controls;
  ${providerSyncControlsSchema}
  DROP TABLE IF EXISTS climb_stats_recompute_pending;
  ${climbStatsRecomputePendingSchema}
  -- After the spray tables: it references spray_wall_versions, which is dropped
  -- and recreated above.
  DROP TABLE IF EXISTS board_climb_revisions;
  ${climbRevisionsSchema}

  -- The Aurora applier's skip log (migration 0187). The worker grant proof in
  -- job-queue-roles.test.ts grants on it, so it has to exist here.
  DROP TABLE IF EXISTS logbook_sync_skips;
  DROP TYPE IF EXISTS logbook_sync_skip_reason;
  CREATE TYPE logbook_sync_skip_reason AS ENUM('invalid_angle', 'invalid_identity', 'normalize_failed', 'db_write_rejected');
  CREATE TABLE logbook_sync_skips (
    "id" bigserial PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "board_type" text NOT NULL,
    "aurora_type" text NOT NULL,
    "aurora_id" text NOT NULL,
    "reason" logbook_sync_skip_reason NOT NULL,
    "detail" text,
    "payload" jsonb,
    "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
    "seen_count" integer DEFAULT 1 NOT NULL
  );
  CREATE UNIQUE INDEX logbook_sync_skips_row_unique ON logbook_sync_skips (user_id, board_type, aurora_type, aurora_id);

  -- The Kilter catalog's layout map (0113) and ingest backlog (0187, 0231).
  -- The routine-provider grant list names both, and the migrator refuses to
  -- grant on a table that does not exist, so they have to exist here.
  DROP TABLE IF EXISTS board_layout_aliases;
  CREATE TABLE board_layout_aliases (
    "board_type" text NOT NULL,
    "layout_uuid" text NOT NULL,
    "layout_id" integer NOT NULL,
    "source" text NOT NULL,
    "first_seen_at" timestamp DEFAULT now() NOT NULL,
    "last_seen_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "board_layout_aliases_board_type_layout_uuid_pk" PRIMARY KEY ("board_type", "layout_uuid"),
    CONSTRAINT "board_layout_aliases_uuid_non_empty" CHECK ("layout_uuid" <> '')
  );
  DROP TABLE IF EXISTS board_climb_ingest_skips;
  CREATE TABLE board_climb_ingest_skips (
    "board_type" text NOT NULL,
    "climb_uuid" text NOT NULL,
    "layout_id" integer,
    "source_layout_uuid" text,
    "reason" text NOT NULL,
    "detail" text,
    "raw_holds" text NOT NULL,
    "frames_count" integer,
    "climb_name" text,
    "setter_username" text,
    "first_seen_at" timestamp DEFAULT now() NOT NULL,
    "last_seen_at" timestamp DEFAULT now() NOT NULL,
    "resolved_at" timestamp,
    "rejected_at" timestamp,
    "rejected_reason" text,
    CONSTRAINT "board_climb_ingest_skips_board_type_climb_uuid_pk" PRIMARY KEY ("board_type", "climb_uuid")
  );
  DROP TABLE IF EXISTS user_analytics_consent_events;
  DROP TABLE IF EXISTS user_activity_days;
  ${analyticsConsentSchema}
  ${sprayWallDeletionSchema}
  ${sessionBoardsSchema}
  ${privacySchema}
  ${narrowedPrivacyTypeCheck}
  ${listedToFollowersSchema}
  ${anonymousOnForeignBoardsSchema};
  ${boardShareLinksSchema}
  ${sessionWorkoutsSchema}
  ${sharedSprayDraftsSchema}
  ${climbMutationReceiptsSchema}
  ${deletedUpstreamPlaylistsSchema}
  ${sprayWallLedSetupsSchema}
  ${sprayWallLedBrightnessSchema}
  DROP TABLE IF EXISTS auth_email_reservation_members;
  DROP TABLE IF EXISTS auth_email_reservations;
  DROP TABLE IF EXISTS auth_email_projection;
  DROP TABLE IF EXISTS auth_security_mutation_events;
  DROP TABLE IF EXISTS auth_subject_cutoffs;
  ${authCurrentStoreFoundationSchema}
  ${legacyWebSignoutSchema}
  ${authWriterAuthoritySchema}
  DROP TABLE IF EXISTS auth_email_verification_tokens;
  DROP TABLE IF EXISTS auth_email_verification_state;
  ${authUidVerificationSchema}
  DROP TABLE IF EXISTS auth_password_recovery_tokens;
  DROP TABLE IF EXISTS auth_password_recovery_state;
  ${authUidPasswordRecoverySchema}
  DROP TABLE IF EXISTS auth_password_guess_windows;
  ${authPasswordGuessWindowsSchema}
  DROP TABLE IF EXISTS auth_web_oauth_intents;
  DROP TABLE IF EXISTS auth_web_oauth_commands;
  ${authWebOAuthIdentitySchema}
  DROP TABLE IF EXISTS auth_account, auth_session, auth_verification, auth_credential_lineage, auth_session_denials, auth_migration_epochs CASCADE;
  ${authAuthoritySchema}
  ${authNativeRevocationSchema}
  ${authDenialIndexSchema}
  DROP TABLE IF EXISTS gym_mcp_write_receipts, oauth_mcp_client_policy, oauth_consent_interactions, oauth_refresh_ancestors, oauth_grants, oauth_subjects, oauth_connections, oauth_app_policy, oauth_consent, oauth_access_token, oauth_refresh_token, oauth_client_assertion, oauth_client_resource, oauth_resource, oauth_client, oauth_verification, oauth_session CASCADE;
  ${partnerOAuthSchema}
  ${gymMcpSchema}
  ${gymMcpReceiptRetentionSchema}
  ${gymMcpMetadataFreshnessSchema}
  DROP TABLE IF EXISTS logbook_changes;
  DROP TABLE IF EXISTS logbook_change_watermark;
  ${logbookChangesSchema};
  ${logbookChangeTriggersSchema};
  -- Test fixtures reset boardsesh_ticks with TRUNCATE; the guard against that
  -- is covered by logbook-changes.test.ts, which enables it for its own test.
  ALTER TABLE boardsesh_ticks DISABLE TRIGGER trg_boardsesh_ticks_logbook_truncate;
  DROP TABLE IF EXISTS logbook_snapshot_chunks;
  DROP TABLE IF EXISTS logbook_snapshots;
  ${logbookSnapshotsSchema};
  ${partnerRevocationTriggerSchema}
  ${logbookSnapshotsConnectionSchema};
  ${partnerPublisherNameSchema}
  ${stampNewCredentialsSchema}
  DROP TABLE IF EXISTS partner_connection_notices, partner_developer_emails, partner_app_cap_audit;
  ${partnerSelfServiceSchema}
  DROP TABLE IF EXISTS partner_developer_bans, partner_app_registrations, partner_app_suspension_audit;
  ${partnerDeveloperModerationSchema}
  ${partnerAppRegistrationsBackfill}
  DROP TABLE IF EXISTS partner_developer_email_sends;
  ${partnerDeveloperEmailSendsSchema}
  DROP TABLE IF EXISTS partner_developer_email_vouches;
  ${partnerDeveloperEmailVouchesSchema}
  DROP INDEX IF EXISTS oauth_client_https_redirect_origins_idx;
  ${partnerRedirectOriginIndexSchema}
  DROP TABLE IF EXISTS app_workout_requests, app_workouts, webhook_deliveries, partner_webhook_outbox, partner_webhook_debounce, partner_webhook_feed_state, partner_webhook_endpoint_state, oauth_client_webhooks;
  ${partnerWorkoutWebhookSchema}
  DROP TRIGGER IF EXISTS trg_partner_account_deletion_events ON users;
  ${partnerLifecycleEventsSchema}
  ${partnerWebhookFencesSchema}
  ${partnerEventGenerationsSchema}
  ${partnerReconcileFairnessSchema}
  ${partnerInitialHistorySchema}
  ${partnerReviewSchema}
  ${partnerNoticeRetentionSchema}
  ${partnerWebhookFairnessSchema}
  ${partnerWorkoutRetentionSchema};
  DROP TABLE IF EXISTS logbook_snapshot_session_chunks;
  DROP TABLE IF EXISTS logbook_session_changes;
  ALTER TABLE board_sessions DROP CONSTRAINT IF EXISTS board_sessions_export_id_unique;
  ALTER TABLE board_sessions DROP COLUMN IF EXISTS export_id;
  ${partnerSessionSyncSchema};
  ${partnerSessionTriggersSchema};
  ${partnerSessionHintPrivacySchema};
  ${offlineWriteDeliverySchema};
  DROP TABLE IF EXISTS sitemap_shard_refreshes;
  ${sitemapSummarySchema};
  DROP TABLE IF EXISTS gym_reporting_board_aliases;
  ALTER TABLE gyms DROP COLUMN IF EXISTS reporting_time_zone;
  ${gymReportingSchema};
  ${gymReportingTickTimeBinding};
  DROP FUNCTION IF EXISTS public.revoke_gym_reporting_aliases_on_board_move();
  ${gymReportingAliasVenueGuard};
  DROP TABLE IF EXISTS gym_reporting_observations;
  ${gymReachObservationsSchema};
  DROP FUNCTION IF EXISTS spray_exposure_board_change(), spray_exposure_wall_change(),
    spray_exposure_version_change(), spray_exposure_policy_change(), spray_exposure_climb_change(),
    spray_exposure_invalidate(text, text, text), spray_exposure_policy_invalidate(text),
    spray_exposure_fence_key(text, text), spray_exposure_climb_key(integer, text) CASCADE;
  DROP TABLE IF EXISTS gym_board_grade_collections, spray_exposure_invalidations,
    spray_exposure_observations, spray_exposure_checkpoints;
  DROP SEQUENCE IF EXISTS spray_exposure_event_seq;
  ${gymInventorySchema};
  ${sprayExposureSchema};
  DROP TABLE IF EXISTS gym_directory_repair_audit;
  ${gymDirectoryRepairAuditSchema};
  ${gymDirectoryRepairActorRetentionSchema};
  DROP TABLE IF EXISTS board_benchmark_marks;
  ${benchmarkMarksSchema};
  DROP TABLE IF EXISTS account_consolidation_batches, account_consolidation_members, account_consolidation_session_proofs, account_consolidation_tick_aliases, account_consolidation_import_aliases, account_consolidation_session_aliases, account_consolidation_group_audits;
  ${consolidationSchema}
`;
