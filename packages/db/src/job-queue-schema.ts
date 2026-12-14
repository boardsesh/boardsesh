import { PgBoss } from 'pg-boss';
import {
  SPRAY_DETECTION_QUEUE,
  SPRAY_DETECTION_COMPLETION_QUEUE,
  SPRAY_DETECTION_DEAD_QUEUE,
  SPRAY_DETECTION_RECONCILE_QUEUE,
  SPRAY_DETECTION_JOB_OPTIONS,
} from '@boardsesh/shared-schema';
import {
  BACKGROUND_JOB_QUEUES,
  BACKGROUND_JOB_QUEUE_OPTIONS,
  BACKGROUND_JOB_RECONCILE_QUEUE,
  BACKGROUND_SCHEDULE_QUEUE,
  BACKGROUND_SCHEDULE_QUEUE_OPTIONS,
  BACKGROUND_WORKER_ROLES,
  jobQueueTransactionAdapter,
  type BackgroundWorkerRole,
} from './background-jobs';

/**
 * The backend's daily popular-board-configs refresh (and the refresh a reader's
 * cache miss asks for). Lives here because the migrator creates the queue.
 */
export const POPULAR_BOARD_CONFIGS_REFRESH_QUEUE = 'popular-board-configs-refresh';

/**
 * `exclusive`: one job queued or running, so the cron and any number of on-miss
 * requests collapse to one. A run takes about 30 s; expiry at 600 s sits under
 * the backend's 900 s Redis lock, so a retry after an expiry finds the lock
 * still held by the stuck run and skips instead of running a second copy.
 */
const POPULAR_BOARD_CONFIGS_REFRESH_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 600,
  retryLimit: 2,
  retryDelay: 300,
} as const;

/**
 * The backend's hourly `board_climb_popularity` refresh (the popular sort's
 * ranking table, docs/data/climb-popularity.md). Lives here because the migrator
 * creates the queue.
 */
export const CLIMB_POPULARITY_REFRESH_QUEUE = 'climb-popularity-refresh';

/**
 * `exclusive`: one job queued or running, so a slow run never overlaps the
 * next hour's. An incremental run takes well under a second; a full pass
 * (a board's first build, then weekly) took 34 s for every board on the dev DB.
 * The handler stops itself before 1,500 s, under this expiry, so pg-boss never
 * starts a second copy beside a live one.
 */
const CLIMB_POPULARITY_REFRESH_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 1_800,
  retryLimit: 2,
  retryDelay: 300,
} as const;

/**
 * The backend's daily `playlist_grade_summaries` refresh (the grade band on
 * playlist cards and Discover's grade filter, docs/data/playlist-grade-summaries.md).
 * Lives here because the migrator creates the queue.
 */
export const PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE = 'playlist-grade-summary-refresh';

/**
 * `exclusive`: one job queued or running, so the daily cron and the one-off
 * backfill a fresh table asks for collapse to one run. The handler stops
 * starting new 50-playlist chunks after 1,500 s, well under this expiry, so
 * pg-boss never starts a second copy beside a live one.
 */
const PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 1_800,
  retryLimit: 2,
  retryDelay: 300,
} as const;

/**
 * The backend's PostHog person erasure (docs/analytics/analytics-consent.md, "Erasure").
 * Two jobs per deleted account or per withdrawal (15 minutes and 7 days after
 * it), enqueued in the transaction that records it. Lives here because the
 * migrator creates the queue.
 */
export const POSTHOG_PERSON_DELETION_QUEUE = 'posthog-person-deletion';

/**
 * Twelve tries with doubling, jittered delays capped at six hours cover a
 * PostHog outage of about a day: pg-boss waits `retryDelay * 2^n * (1 + rand) / 2`
 * before retry n, so 60 to 120 s, then 2 to 4 min, ... then 6 h. All twelve
 * take 26.5 to 32.5 hours.
 *
 * A job (the account id, a reason, a pass and the anonymous ids discovered for
 * it, nothing else) waits up to 14 days past its start time while queued or
 * between retries (`retentionSeconds`, stated here). Each pass is two jobs: a
 * discovery and the delete step it queues. The backend registers no worker until it holds the erasure
 * key, so 14 days is how long a missing key can go unnoticed before jobs are
 * lost. A job is kept 7 days after it completes or fails (`deleteAfterSeconds`)
 * so an operator can retry a failed erasure by hand.
 *
 * Pinned by posthog-person-deletion-enqueue.test.ts.
 */
export const POSTHOG_PERSON_DELETION_QUEUE_OPTIONS = {
  retryLimit: 12,
  retryDelay: 60,
  retryBackoff: true,
  retryDelayMax: 6 * 60 * 60,
  expireInSeconds: 120,
  retentionSeconds: 14 * 24 * 60 * 60,
  deleteAfterSeconds: 7 * 24 * 60 * 60,
} as const;

/**
 * Completed jobs of the once-a-minute crons (the two reconcilers and pg-boss's
 * own `__pgboss__send-it` dispatcher) are kept 1 day, not pg-boss's 7-day
 * default. The queue-stats monitor seq-scans this table on every pass.
 */
export const CRON_JOB_DELETE_AFTER_SECONDS = 24 * 60 * 60;

/**
 * The backend's hourly partner OAuth retention sweep (docs/integrations/integration-platform.md,
 * "Retention sweep"). Lives here because the migrator creates the queue.
 */
export const PARTNER_OAUTH_SWEEP_QUEUE = 'partner-oauth-sweep';
export const PARTNER_CONNECTION_NOTICES_QUEUE = 'partner-connection-notices';
export const APP_WORKOUT_EXPIRY_QUEUE = 'app-workout-expiry';
export const SESSION_INACTIVITY_QUEUE = 'session-inactivity';
export const PARTNER_WEBHOOK_DELIVERY_QUEUE = 'partner-webhook-delivery';
export const PARTNER_WEBHOOK_MAINTENANCE_QUEUE = 'partner-webhook-maintenance';

const PARTNER_CONNECTION_NOTICES_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 300,
  retryLimit: 3,
  retryDelay: 60,
  retryBackoff: true,
} as const;

/**
 * `exclusive`: one run queued or running across every replica. A run stops
 * starting batches after 30 s, far under this expiry, so pg-boss never starts a
 * second copy beside a live one (a second copy would still be safe: the sweep
 * skips every row another transaction holds). A failed run is retried once; the
 * next hour's run covers anything it left.
 */
const PARTNER_OAUTH_SWEEP_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 600,
  retryLimit: 1,
  retryDelay: 300,
} as const;

/**
 * The backend's hourly directory-report sweep (docs/product/directory-reports.md):
 * the seven-day reminder, the fourteen-day hand-off to the admin queue, and the
 * admin's daily digest email. Lives here because the migrator creates the queue.
 */
export const DIRECTORY_REPORT_SWEEP_QUEUE = 'directory-report-sweep';

/**
 * `exclusive`: one run queued or running across every replica. A run touches a
 * few rows and sends at most one email, well under this expiry. A failed run is
 * retried once; the next hour's run covers anything it left, because every step
 * reads what is due rather than what changed since the last run.
 */
const DIRECTORY_REPORT_SWEEP_QUEUE_OPTIONS = {
  policy: 'exclusive',
  expireInSeconds: 600,
  retryLimit: 1,
  retryDelay: 300,
} as const;

type TablePrivilege = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

/** One GRANT on a `public` table, optionally limited to some columns. */
export type WorkerTableGrant = {
  table: string;
  privileges: readonly TablePrivilege[];
  columns?: readonly string[];
};

/**
 * What syncing one climber's Aurora or Kilter account reads and writes: the
 * credential bookkeeping and fences, then everything the two user-sync
 * appliers touch (`apply-user-logbook.ts`, aurora `user-sync.ts`, kilter
 * `user-sync.ts`, and the stats recompute they both call).
 */
/**
 * What the stats recompute reads for the spray climbers'-vote grade (#5971,
 * `climb-stats/climber-vote-grade.ts`): the approved community grade at the
 * key and the board's grade scale it is matched against. Every role that runs
 * the recompute needs it. The recompute only names these tables when a key is
 * a spray key, so a Kilter or Aurora recompute keeps working on a worker that
 * starts before the migrator has granted them.
 */
const RECOMPUTE_VOTE_GRADE_GRANTS: readonly WorkerTableGrant[] = [
  {
    table: 'climb_community_status',
    privileges: ['SELECT'],
    columns: ['board_type', 'climb_uuid', 'angle', 'community_grade'],
  },
  { table: 'board_difficulty_grades', privileges: ['SELECT'], columns: ['board_type', 'difficulty', 'boulder_name'] },
];

const PROVIDER_SYNC_WRITE: readonly TablePrivilege[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
const PROVIDER_SYNC_GRANTS: readonly WorkerTableGrant[] = [
  // Status, token and failure bookkeeping on the credential; the link
  // generation, lease and pending run on the control row. Rows are never
  // created or deleted by a worker: linking and unlinking are the backend's.
  { table: 'aurora_credentials', privileges: ['SELECT', 'UPDATE'] },
  { table: 'provider_sync_controls', privileges: ['SELECT', 'UPDATE'] },
  // Read only: the name the stats recompute crowns a climb's first
  // ascensionist with (COALESCE(display_name, name)), and nothing else of the
  // user: no email, no image. Then the board mapping, and the climb aliases
  // both appliers resolve canonical climbs through.
  { table: 'users', privileges: ['SELECT'], columns: ['id', 'name'] },
  { table: 'user_profiles', privileges: ['SELECT'], columns: ['user_id', 'display_name'] },
  { table: 'user_board_mappings', privileges: ['SELECT'] },
  { table: 'board_climb_aliases', privileges: ['SELECT'] },
  // The logbook and its skip log.
  { table: 'boardsesh_ticks', privileges: PROVIDER_SYNC_WRITE },
  { table: 'logbook_sync_skips', privileges: PROVIDER_SYNC_WRITE },
  // Aurora's per-user tables and the incremental sync cursor.
  { table: 'board_users', privileges: PROVIDER_SYNC_WRITE },
  { table: 'board_walls', privileges: PROVIDER_SYNC_WRITE },
  { table: 'board_climbs', privileges: PROVIDER_SYNC_WRITE },
  { table: 'board_tags', privileges: PROVIDER_SYNC_WRITE },
  { table: 'board_circuits', privileges: PROVIDER_SYNC_WRITE },
  { table: 'board_user_syncs', privileges: PROVIDER_SYNC_WRITE },
  // The stats recompute after a logbook write, and Kilter's ratings.
  { table: 'board_climb_stats', privileges: PROVIDER_SYNC_WRITE },
  { table: 'board_climb_ratings', privileges: PROVIDER_SYNC_WRITE },
  // Circuits mirrored as playlists.
  { table: 'playlists', privileges: PROVIDER_SYNC_WRITE },
  { table: 'playlist_climbs', privileges: PROVIDER_SYNC_WRITE },
  { table: 'playlist_ownership', privileges: PROVIDER_SYNC_WRITE },
  // The circuits the climber deleted in Boardsesh, which both circuit writers
  // skip (#7240). Read only: the backend records them on delete and clears
  // them on unlink.
  { table: 'user_deleted_upstream_playlists', privileges: ['SELECT'] },
  // Written by the boardsesh_ticks and playlist* delete triggers (offline sync tombstones).
  { table: 'sync_deletions', privileges: ['INSERT'] },
  // The stats keys a page or flush still owes a recompute: marked (upsert) in
  // the page transaction, locked, recomputed and deleted in the batch after it.
  { table: 'climb_stats_recompute_pending', privileges: PROVIDER_SYNC_WRITE },
  ...RECOMPUTE_VOTE_GRADE_GRANTS,
];

const CATALOG_WRITE: readonly TablePrivilege[] = ['SELECT', 'INSERT', 'UPDATE'];

/**
 * What the routine-provider role's board-wide families write on top of a user
 * sync: the Aurora shared sync (aurora-sync `shared-sync.ts`, via
 * `db/table-select.ts`), the Kilter catalog sync with its deletions, stats
 * repair and history snapshot (kilter-sync `catalog-*.ts`, `deletions.ts`,
 * `stats-repair.ts`), and the public location syncs for Aurora, Kilter and
 * MoonBoard (`@boardsesh/location-sync`'s `upsert.ts`, the gym-wall crawl).
 */
const ROUTINE_PROVIDER_EXTRA_GRANTS: readonly WorkerTableGrant[] = [
  // The routine cycle creates the control row of a credential linked before
  // control rows existed (ON CONFLICT DO NOTHING, no new generation), so it can
  // fence that account's batches like any other.
  { table: 'provider_sync_controls', privileges: ['INSERT'] },
  // Aurora's shared catalog tables.
  { table: 'board_products', privileges: CATALOG_WRITE },
  { table: 'board_sets', privileges: CATALOG_WRITE },
  { table: 'board_product_sizes', privileges: CATALOG_WRITE },
  { table: 'board_holes', privileges: CATALOG_WRITE },
  { table: 'board_layouts', privileges: CATALOG_WRITE },
  { table: 'board_placement_roles', privileges: CATALOG_WRITE },
  { table: 'board_leds', privileges: CATALOG_WRITE },
  { table: 'board_placements', privileges: CATALOG_WRITE },
  { table: 'board_product_sizes_layouts_sets', privileges: CATALOG_WRITE },
  { table: 'board_beta_links', privileges: CATALOG_WRITE },
  { table: 'board_attempts', privileges: CATALOG_WRITE },
  { table: 'board_kits', privileges: CATALOG_WRITE },
  { table: 'board_climb_holds', privileges: CATALOG_WRITE },
  // Quantum seeds the fixed grade reference before importing climbs. The
  // upsert reads and updates the labels and listing status, and keeps the key.
  { table: 'board_difficulty_grades', privileges: ['SELECT'], columns: ['route_name', 'is_listed'] },
  {
    table: 'board_difficulty_grades',
    privileges: ['INSERT'],
    columns: ['board_type', 'difficulty', 'boulder_name', 'route_name', 'is_listed'],
  },
  { table: 'board_difficulty_grades', privileges: ['UPDATE'], columns: ['boulder_name', 'route_name', 'is_listed'] },
  // Aurora's per-table cursors, the shared-sync and catalog cooldown slots and
  // the weekly repair and snapshot watermarks.
  { table: 'board_shared_syncs', privileges: CATALOG_WRITE },
  { table: 'board_climb_stats_history', privileges: ['SELECT', 'INSERT'] },
  // Kilter's catalog: folded aliases (and the deletions that drop them), the
  // layout map, and the backlog of climbs it could not ingest.
  { table: 'board_climb_aliases', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  { table: 'board_layout_aliases', privileges: CATALOG_WRITE },
  { table: 'board_climb_ingest_skips', privileges: CATALOG_WRITE },
  // "New climbs from a setter you follow": who follows whom, and the notification.
  { table: 'setter_follows', privileges: ['SELECT'] },
  { table: 'user_follows', privileges: ['SELECT'] },
  { table: 'notifications', privileges: ['SELECT', 'INSERT'] },
  // Public gym and board locations.
  { table: 'gyms', privileges: CATALOG_WRITE },
  { table: 'user_boards', privileges: CATALOG_WRITE },
  { table: 'location_sync_gym_sources', privileges: CATALOG_WRITE },
  { table: 'kilter_wall_sources', privileges: CATALOG_WRITE },
  // Read only: Kilter's Verified pass refuses to run until the frozen Aurora
  // grades exist. Nothing writes to this table after its migration.
  { table: 'kilter_aurora_benchmarks', privileges: ['SELECT'] },
  // Read only: the physical gym match weighs a candidate by its claims,
  // members, followers and comments before adopting it.
  { table: 'gym_claims', privileges: ['SELECT'] },
  { table: 'gym_members', privileges: ['SELECT'] },
  { table: 'gym_follows', privileges: ['SELECT'] },
  { table: 'comments', privileges: ['SELECT'], columns: ['entity_id', 'entity_type', 'deleted_at'] },
  // The system user that owns public catalog boards, created on first use
  // (ON CONFLICT DO NOTHING). Drizzle names every column of the table in the
  // INSERT, defaults included, so each needs the column grant; none is readable.
  {
    table: 'users',
    privileges: ['INSERT'],
    columns: ['id', 'name', 'email', 'emailVerified', 'image', 'created_at', 'updated_at'],
  },
];

/**
 * What `climb-stats-self-heal` reads and writes: the stale-key scan and the
 * bulk recompute (`climb-stats/self-heal.ts`, `recompute.ts`). Column grants
 * keep the tick notes, comments and the rest of a climber's row out of reach.
 */
const CLIMB_STATS_SELF_HEAL_GRANTS: readonly WorkerTableGrant[] = [
  {
    table: 'boardsesh_ticks',
    privileges: ['SELECT'],
    columns: [
      'id',
      'user_id',
      'board_type',
      'climb_uuid',
      'angle',
      'status',
      'origin',
      'quality',
      'difficulty',
      'climbed_at',
      'updated_at',
      'kilter_id',
      'kilter_synced_at',
      'kilter_detached_at',
      // Unused since the holds-epoch rule was removed (#6023); a worker image
      // from before that still reads it. Goes when the column is dropped.
      'climb_revision',
    ],
  },
  {
    table: 'board_climbs',
    privileges: ['SELECT'],
    // `holds_revision_number`: unused since the holds-epoch rule was removed
    // (#6023), kept for a worker image from before that. Goes with the column.
    columns: ['uuid', 'board_type', 'user_id', 'holds_revision_number'],
  },
  { table: 'board_climb_stats', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  // Pending keys a stopped worker left behind: read `FOR UPDATE SKIP LOCKED`
  // (which needs UPDATE), recomputed, deleted. The tick scan's recompute also
  // upserts a marker for each of its keys first (INSERT) to hold its lock.
  { table: 'climb_stats_recompute_pending', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  // The first ascensionist's crown: COALESCE(display_name, name).
  { table: 'users', privileges: ['SELECT'], columns: ['id', 'name'] },
  { table: 'user_profiles', privileges: ['SELECT'], columns: ['user_id', 'display_name'] },
  ...RECOMPUTE_VOTE_GRADE_GRANTS,
];

/** Personal archives: selected climbing and delivery fields, with no credentials or catalogue writes. */
const USER_DATA_EXPORT_GRANTS: readonly WorkerTableGrant[] = [
  { table: 'users', privileges: ['SELECT'], columns: ['id', 'name', 'email', 'created_at'] },
  // The archive's `projectNewsEmail` history (docs/product/project-news-email.md).
  {
    table: 'user_project_news_email_events',
    privileges: ['SELECT'],
    columns: ['id', 'user_id', 'subscribed', 'source', 'decided_at'],
  },
  {
    table: 'offline_write_deliveries',
    privileges: ['SELECT'],
    columns: [
      'user_id',
      'delivery_id',
      'table_name',
      'operation',
      'queued_at',
      'client_state',
      'server_accepted_at',
      'server_rejected_at',
      'reconciled_reported_at',
    ],
  },
  // The shared spray visibility predicate reads only access-control fields.
  { table: 'spray_walls', privileges: ['SELECT'], columns: ['board_uuid', 'layout_id', 'deleted_at', 'hidden_at'] },
  {
    table: 'user_boards',
    privileges: ['SELECT'],
    columns: ['uuid', 'owner_id', 'gym_id', 'is_public', 'is_unlisted', 'deleted_at'],
  },
  {
    table: 'resource_privacy',
    privileges: ['SELECT'],
    columns: ['kind', 'resource_id', 'audience', 'inherit_followers'],
  },
  { table: 'resource_grants', privileges: ['SELECT'], columns: ['kind', 'resource_id', 'user_id', 'status'] },
  { table: 'user_follows', privileges: ['SELECT'], columns: ['follower_id', 'following_id'] },
  { table: 'gym_members', privileges: ['SELECT'], columns: ['gym_id', 'user_id'] },
  {
    table: 'boardsesh_ticks',
    privileges: ['SELECT'],
    columns: [
      'id',
      'uuid',
      'user_id',
      'board_type',
      'climb_uuid',
      'angle',
      'status',
      'attempt_count',
      'quality',
      'difficulty',
      'comment',
      'is_mirror',
      'is_benchmark',
      'board_id',
      'session_id',
      'origin',
      'climbed_at',
      'created_at',
      'updated_at',
    ],
  },
  {
    table: 'board_climbs',
    privileges: ['SELECT'],
    columns: [
      'uuid',
      'board_type',
      'user_id',
      'name',
      'layout_id',
      'frames',
      'frames_count',
      'frames_pace',
      'angle',
      'created_at',
      'updated_at',
      'is_draft',
      'is_listed',
      'description',
      'characteristics',
    ],
  },
  { table: 'board_climb_aliases', privileges: ['SELECT'], columns: ['board_type', 'alias_uuid', 'canonical_uuid'] },
  { table: 'board_difficulty_grades', privileges: ['SELECT'], columns: ['board_type', 'difficulty', 'boulder_name'] },
  {
    table: 'user_favorites',
    privileges: ['SELECT'],
    columns: ['id', 'user_id', 'board_name', 'climb_uuid', 'angle', 'created_at', 'updated_at'],
  },
  {
    table: 'playlists',
    privileges: ['SELECT'],
    columns: [
      'id',
      'uuid',
      'board_type',
      'layout_id',
      'name',
      'color',
      'icon',
      'description',
      'is_public',
      'created_at',
      'updated_at',
    ],
  },
  { table: 'playlist_ownership', privileges: ['SELECT'], columns: ['playlist_id', 'user_id', 'role'] },
  {
    table: 'playlist_climbs',
    privileges: ['SELECT'],
    columns: ['id', 'playlist_id', 'climb_uuid', 'angle', 'position', 'added_at', 'updated_at'],
  },
];

/**
 * Accepted integration snapshots and the current connection are read by
 * integration-export and strava-revocation. Only delivery/token bookkeeping
 * is writable: linking, snapshot creation and row deletion stay with the
 * backend. Revocation clears consent and exported data, then rotates the
 * connection fence.
 */
const INTEGRATION_DELIVERY_GRANTS: readonly WorkerTableGrant[] = [
  { table: 'integration_credentials', privileges: ['SELECT'] },
  {
    table: 'integration_credentials',
    privileges: ['UPDATE'],
    columns: [
      'encrypted_access_token',
      'encrypted_refresh_token',
      'token_expires_at',
      'status',
      'last_error',
      'last_sync_at',
      'updated_at',
      'external_account_id',
      'external_account_name',
      'scopes',
      'connection_generation',
      'auto_sync_enabled',
      'auto_sync_enabled_at',
    ],
  },
  { table: 'integration_exports', privileges: ['SELECT'] },
  {
    table: 'integration_exports',
    privileges: ['UPDATE'],
    columns: [
      'status',
      'error',
      'updated_at',
      'dispatched_at',
      'attempt_count',
      'job_run_id',
      'external_activity_id',
      'external_account_id',
      'snapshot',
      'synced_at',
    ],
  },
  // Reauthorize access and automatic sharing against current state. No
  // session names, notes, coordinates or other participants' summaries.
  {
    table: 'board_sessions',
    privileges: ['SELECT'],
    columns: ['id', 'created_by_user_id', 'origin', 'status', 'timezone', 'is_public', 'ended_at'],
  },
  { table: 'boardsesh_ticks', privileges: ['SELECT'], columns: ['uuid', 'user_id', 'session_id'] },
  {
    table: 'resource_privacy',
    privileges: ['SELECT'],
    columns: [
      'kind',
      'resource_id',
      'audience',
      'location_audience',
      'inherit_followers',
      'listed_to_followers',
      'revision',
    ],
  },
  { table: 'resource_grants', privileges: ['SELECT'], columns: ['kind', 'resource_id', 'user_id', 'status'] },
  { table: 'board_session_participants', privileges: ['SELECT'], columns: ['session_id', 'user_id'] },
  { table: 'user_follows', privileges: ['SELECT'], columns: ['id', 'follower_id', 'following_id'] },
];

/**
 * What `spray-wall-art` reads and writes: one version's photo key, frame and
 * pins, the wall's canonical frame, the holds alive at that version, and the
 * version's `art` column, which is the only thing it writes. No owner,
 * visibility or public-copy column: the job renders what the backend queued
 * and decides nothing about who may see it.
 */
/**
 * What `reclaim-logbook-snapshots` reads and writes: a snapshot's identity and
 * expiry, claimed `FOR UPDATE SKIP LOCKED` (which needs an UPDATE grant), and
 * the rows it deletes. Column grants keep tick/session chunk payloads and a snapshot's
 * binding out of reach; the job never needs them.
 */
const LOGBOOK_SNAPSHOT_RECLAIM_GRANTS: readonly WorkerTableGrant[] = [
  { table: 'logbook_snapshots', privileges: ['SELECT'], columns: ['id', 'expires_at'] },
  { table: 'logbook_snapshots', privileges: ['UPDATE'], columns: ['expires_at'] },
  { table: 'logbook_snapshots', privileges: ['DELETE'] },
  { table: 'logbook_snapshot_chunks', privileges: ['SELECT'], columns: ['snapshot_id', 'chunk_index'] },
  { table: 'logbook_snapshot_chunks', privileges: ['DELETE'] },
  { table: 'logbook_snapshot_session_chunks', privileges: ['SELECT'], columns: ['snapshot_id', 'chunk_index'] },
  { table: 'logbook_snapshot_session_chunks', privileges: ['DELETE'] },
];

/**
 * What `prune-logbook-changes` reads and writes: a change row's position and
 * age, claimed `FOR UPDATE SKIP LOCKED` (which needs UPDATE on one column), the
 * rows it deletes, and the retention watermark. Never whose logbook a row
 * belongs to (`user_id`), which tick/session it names, its removal flag, or the feed generation.
 */
const LOGBOOK_CHANGE_PRUNE_GRANTS: readonly WorkerTableGrant[] = [
  { table: 'logbook_changes', privileges: ['SELECT'], columns: ['seq', 'txid', 'created_at'] },
  { table: 'logbook_changes', privileges: ['UPDATE'], columns: ['created_at'] },
  { table: 'logbook_changes', privileges: ['DELETE'] },
  { table: 'logbook_session_changes', privileges: ['SELECT'], columns: ['seq', 'txid', 'created_at'] },
  { table: 'logbook_session_changes', privileges: ['UPDATE'], columns: ['created_at'] },
  { table: 'logbook_session_changes', privileges: ['DELETE'] },
  {
    table: 'logbook_change_watermark',
    privileges: ['SELECT'],
    columns: ['id', 'pruned_through_txid', 'pruned_through_seq'],
  },
  {
    table: 'logbook_change_watermark',
    privileges: ['UPDATE'],
    columns: ['pruned_through_txid', 'pruned_through_seq', 'updated_at'],
  },
];

const SPRAY_WALL_ART_GRANTS: readonly WorkerTableGrant[] = [
  {
    table: 'spray_walls',
    privileges: ['SELECT'],
    columns: ['id', 'board_uuid', 'reference_width', 'reference_height', 'deleted_at'],
  },
  {
    table: 'spray_wall_versions',
    privileges: ['SELECT'],
    columns: [
      'id',
      'wall_id',
      'version_number',
      'status',
      'photo_key',
      'photo_width',
      'photo_height',
      'anchors',
      'homography',
      'art',
    ],
  },
  { table: 'spray_wall_versions', privileges: ['UPDATE'], columns: ['art'] },
  // `aliveHolds` reads every hold column; geometry, colour and provenance only.
  { table: 'spray_wall_holds', privileges: ['SELECT'] },
];

/**
 * What `community-monthly-stats` reads on top of the rest of the batch list:
 * the monthly community recap (lighting and sending totals, new accounts, the
 * top public gyms and the top climbers). Read-only. Each entry adds only the
 * columns the batch list does not already grant; a column-level GRANT adds to
 * what the login holds, so a table may appear here and above.
 */
const COMMUNITY_MONTHLY_STATS_GRANTS: readonly WorkerTableGrant[] = [
  // Only Boardsesh's own LED writes count as lighting; imported displays
  // (`source <> 'boardsesh'`) are history, not activity.
  { table: 'board_climb_events', privileges: ['SELECT'], columns: ['source'] },
  // ENUMERABLE_GYM_BOARDS: a gym ranks only on its public, listed boards. The
  // spray-wall half of the tick privacy rule reads the same flag.
  { table: 'user_boards', privileges: ['SELECT'], columns: ['is_unlisted'] },
  // The gym ranking's rows: identity for the join, the public name and slug
  // the dashboard links, and the two flags that keep a private or deleted gym
  // out. No owner, contact, address or coordinates.
  { table: 'gyms', privileges: ['SELECT'], columns: ['id', 'name', 'slug', 'is_public', 'is_listed', 'deleted_at'] },
  // The tick privacy rule finds a tick's own audience in content_privacy by
  // the tick's uuid. Still no comments, sessions or media.
  { table: 'boardsesh_ticks', privileges: ['SELECT'], columns: ['uuid'] },
  // New accounts per month. Never the account name, email or image: a ranked
  // climber is named by their display name only.
  { table: 'users', privileges: ['SELECT'], columns: ['created_at'] },
  // A ranked climber's chosen name, and their opt-out from being named on
  // boards they don't own. Never avatar or social links.
  { table: 'user_profiles', privileges: ['SELECT'], columns: ['display_name', 'anonymous_on_foreign_boards'] },
  // The spray-wall half of the tick privacy rule, for a signed-out reader:
  // whether a wall is public, unlisted or neither. With no viewer the rule
  // names no follow, grant or membership table (sprayResourceVisibility), so
  // none of those is granted.
  { table: 'resource_privacy', privileges: ['SELECT'], columns: ['kind', 'resource_id', 'audience'] },
];

/**
 * Data grants per worker role, on top of the pg-boss DML and the ledger every
 * worker login gets. Each list is exactly what that role's families read and
 * write, and is proven by running every family under the restricted role in
 * packages/backend/src/services/__tests__/job-queue-roles.test.ts. Sequences
 * owned by a table the role may INSERT into get USAGE. Roles whose families
 * ship later add their lists in the PR that ships them.
 */
export const WORKER_ROLE_DATA_GRANTS: Record<BackgroundWorkerRole, readonly WorkerTableGrant[]> = {
  'cnc-interactive': [
    { table: 'cnc_computations', privileges: ['SELECT'] },
    { table: 'cnc_computations', privileges: ['UPDATE'], columns: ['status', 'result', 'error_code'] },
  ],
  'cnc-generation': [
    { table: 'cnc_orders', privileges: ['SELECT'] },
    {
      table: 'cnc_orders',
      privileges: ['UPDATE'],
      columns: [
        'status',
        'attempts',
        'claim_token',
        'worker_id',
        'claimed_at',
        'heartbeat_at',
        'last_error',
        'updated_at',
        'generated_at',
        'zip_key',
        'zip_size_bytes',
        'zip_sha256',
        'fingerprint_manifest',
        'preview_zip_key',
        'preview_zip_size_bytes',
        'preview_generated_at',
        'preview_keys',
        'previews_generated',
      ],
    },
    { table: 'cnc_art_assets', privileges: ['SELECT'] },
  ],
  // aurora-user-sync, kilter-user-sync.
  'interactive-import': PROVIDER_SYNC_GRANTS,
  // provider-routine-cycle (a user sync), aurora-shared-sync,
  // kilter-catalog-sync, quantum-catalog-sync, moonboard-locations-sync.
  'routine-provider': [...PROVIDER_SYNC_GRANTS, ...ROUTINE_PROVIDER_EXTRA_GRANTS],
  // climb-stats-self-heal, user-data-export, spray-wall-art, reclaim-logbook-snapshots,
  // prune-logbook-changes, integration-export, strava-revocation.
  'maintenance-delivery': [
    ...CLIMB_STATS_SELF_HEAL_GRANTS,
    ...USER_DATA_EXPORT_GRANTS,
    ...INTEGRATION_DELIVERY_GRANTS,
    ...SPRAY_WALL_ART_GRANTS,
    ...LOGBOOK_SNAPSHOT_RECLAIM_GRANTS,
    ...LOGBOOK_CHANGE_PRUNE_GRANTS,
  ],
  // refresh-recommendations, refresh-hold-features, refresh-climb-grades,
  // refresh-climb-neighbors, export-board-snapshots, spray-wall-health,
  // community-monthly-stats.
  batch: [
    // Public recommendation cohorts must apply current account/item privacy.
    // No private profile text or follower identities are read by this job.
    { table: 'user_profiles', privileges: ['SELECT'], columns: ['user_id', 'is_private', 'privacy_revision'] },
    {
      table: 'content_privacy',
      privileges: ['SELECT'],
      columns: ['entity_type', 'entity_id', 'owner_id', 'audience', 'public_consent_revision'],
    },
    // Catalog and history the jobs scan.
    { table: 'board_climbs', privileges: ['SELECT'] },
    { table: 'board_climb_stats', privileges: ['SELECT'] },
    // Plays refresh owns only this server-side count; never grades or sync cursors.
    { table: 'board_climb_stats', privileges: ['UPDATE'], columns: ['play_count'] },
    { table: 'board_climb_holds', privileges: ['SELECT'] },
    { table: 'board_placements', privileges: ['SELECT'] },
    { table: 'board_holes', privileges: ['SELECT'] },
    { table: 'board_sets', privileges: ['SELECT'] },
    { table: 'board_product_sizes_layouts_sets', privileges: ['SELECT'] },
    { table: 'board_climb_embeddings', privileges: ['SELECT'] },
    { table: 'board_climb_aliases', privileges: ['SELECT'] },
    // The grade model's rater and behaviour evidence: the outcome columns of
    // each tick (never comments, sessions or media), plus which gym a tick's
    // board belongs to (two columns of user_boards, nothing else).
    {
      table: 'boardsesh_ticks',
      privileges: ['SELECT'],
      columns: [
        'user_id',
        'board_type',
        'climb_uuid',
        'angle',
        'status',
        'attempt_count',
        'origin',
        'difficulty',
        'board_id',
        'climbed_at',
      ],
    },
    // Which gym a tick's board belongs to, plus the columns the weekly
    // spray-wall health roll-up folds its roster from (#6062): identity for
    // the join, ownership for the second-climber split, visibility flags for
    // the stock counts. Never names, locations, settings or coordinates.
    {
      table: 'user_boards',
      privileges: ['SELECT'],
      columns: ['id', 'gym_id', 'uuid', 'owner_id', 'board_type', 'is_public', 'created_at', 'deleted_at', 'slug'],
    },
    // The spray-wall fleet the health roll-up counts: the wall roster (join
    // key, layout for climbs, hold stock, deletion/hide state), the reset
    // history, and the report queue. No photos, no versions' payloads.
    {
      table: 'spray_walls',
      privileges: ['SELECT'],
      columns: ['id', 'board_uuid', 'layout_id', 'hold_count', 'deleted_at', 'hidden_at'],
    },
    { table: 'spray_wall_versions', privileges: ['SELECT'], columns: ['wall_id', 'status', 'published_at'] },
    { table: 'spray_wall_reports', privileges: ['SELECT'], columns: ['wall_id', 'created_at'] },
    // "Lit" for a wall with no LEDs (board_climb_events): the weekly roll-up's
    // lighting side. Only the board/climb/user columns the aggregates group
    // by, and the confirmation time the window filters on.
    {
      table: 'board_climb_events',
      privileges: ['SELECT'],
      columns: ['board_id', 'board_type', 'climb_uuid', 'user_id', 'confirmed_at', 'angle', 'seq', 'source'],
    },
    // The recommendations job's writes.
    { table: 'board_setter_stats', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    { table: 'board_climb_send_stats', privileges: ['SELECT', 'INSERT', 'DELETE'] },
    { table: 'playlists', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    { table: 'playlist_ownership', privileges: ['SELECT', 'INSERT'] },
    { table: 'playlist_climbs', privileges: ['SELECT', 'INSERT', 'DELETE'] },
    // The generated playlists' grade bands, recomputed when the job swaps their
    // climbs (refreshPlaylistGradeSummariesFor: upsert, delete). Granted with
    // the table's own migration, so a worker image that ships the recompute
    // can't start ahead of the grant (docs/backend/background-workers.md).
    { table: 'playlist_grade_summaries', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
    // Written in the same transaction as the grade band: the layout most of a
    // playlist's climbs are on (#8387).
    { table: 'playlist_layout_summaries', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
    // Written by the playlist_climbs delete trigger (offline sync tombstones).
    { table: 'sync_deletions', privileges: ['INSERT'] },
    { table: 'board_climb_stats_history', privileges: ['SELECT', 'INSERT'] },
    // The new-benchmarks ledger the job diffs into: new marks are inserted,
    // cleared and relisted marks updated, never deleted
    // (docs/data/new-benchmarks.md). Granted with the table's own migration,
    // ahead of the job code that writes it.
    { table: 'board_benchmark_marks', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    // The weekly history-snapshot watermark.
    { table: 'board_shared_syncs', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    // The two reserved system users. ON CONFLICT (id) reads the id; no other
    // column of users is readable or writable.
    { table: 'users', privileges: ['SELECT'], columns: ['id'] },
    { table: 'users', privileges: ['INSERT'], columns: ['id', 'name', 'email'] },
    // The hold-features job's writes.
    { table: 'board_hold_features', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    { table: 'user_hold_classifications', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    // The grade job's writes.
    { table: 'board_climb_grades', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
    { table: 'board_grade_coefficients', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    // The neighbours job's writes: the lists, the per-board watermark and
    // build state, and the groups a full build has finished. It reads only
    // board_climbs besides these.
    { table: 'board_climb_neighbors', privileges: ['SELECT', 'INSERT', 'DELETE'] },
    { table: 'board_climb_neighbor_runs', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    { table: 'board_climb_neighbor_group_runs', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
    // export-board-snapshots writes nothing. The per-layout artifacts read
    // board_climbs, board_climb_stats and board_climb_grades (above); the
    // catalogue artifact reads every CATALOG_SNAPSHOT_TABLES entry. Its deletion
    // replay observer also needs pg_read_all_stats, a predefined role this
    // migrator cannot grant: the admin grants it when provisioning the login
    // (docs/backend/background-workers.md).
    { table: 'board_products', privileges: ['SELECT'] },
    { table: 'board_layouts', privileges: ['SELECT'] },
    { table: 'board_product_sizes', privileges: ['SELECT'] },
    { table: 'board_placement_roles', privileges: ['SELECT'] },
    { table: 'board_leds', privileges: ['SELECT'] },
    { table: 'board_kits', privileges: ['SELECT'] },
    { table: 'board_difficulty_grades', privileges: ['SELECT'] },
    { table: 'board_attempts', privileges: ['SELECT'] },
    // Origin columns let the exporter exclude user-attached links from the
    // immutable public catalogue. CATALOG_SNAPSHOT_EXCLUDED_COLUMNS also drops
    // those columns from the output. The catalogue lists columns through information_schema.columns,
    // which shows only granted ones, so a new column must be added here or the
    // export silently leaves it out; job-queue-roles-snapshots.test.ts compares the
    // restricted column lists with the owner's.
    {
      table: 'board_beta_links',
      privileges: ['SELECT'],
      columns: [
        'board_type',
        'climb_uuid',
        'link',
        'foreign_username',
        'angle',
        'thumbnail',
        'is_listed',
        'created_at',
        'shortcode',
        'video_identity',
        'created_by_user_id',
        'tick_uuid',
        'board_id',
      ],
    },
    ...COMMUNITY_MONTHLY_STATS_GRANTS,
  ],
};

/** The table-level ledger grant every worker login needs; its DELETE stays with the backend. */
const LEDGER_GRANT: WorkerTableGrant = {
  table: 'background_job_runs',
  privileges: ['SELECT', 'INSERT', 'UPDATE'],
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type WorkerLogin = { login: string; role?: BackgroundWorkerRole };

/**
 * Parse one `MIGRATION_WORKER_ROLES` entry: `<worker-role>=<login>` grants the
 * role's data tables, a bare `<login>` only the queue and ledger.
 */
export function parseWorkerLogin(entry: string): WorkerLogin {
  const separator = entry.indexOf('=');
  if (separator < 0) {
    if (!IDENTIFIER.test(entry)) {
      throw new Error('Invalid job queue role');
    }
    return { login: entry };
  }
  const role = entry.slice(0, separator);
  const login = entry.slice(separator + 1);
  if (!(BACKGROUND_WORKER_ROLES as readonly string[]).includes(role)) {
    throw new Error('Invalid worker role');
  }
  if (!IDENTIFIER.test(login)) {
    throw new Error('Invalid job queue role');
  }
  return { login, role: role as BackgroundWorkerRole };
}

/**
 * A SQL string literal (what `quote_literal` returns). Every value passed here
 * already matched IDENTIFIER; this is the second guard, not the only one.
 */
function sqlLiteral(value: string): string {
  if (!IDENTIFIER.test(value)) {
    throw new Error('Invalid grant identifier');
  }
  return `'${value.replaceAll("'", "''")}'`;
}

function sqlTextArray(values: readonly string[]): string {
  return `ARRAY[${values.map(sqlLiteral).join(', ')}]::text[]`;
}

/** One GRANT, built inside PL/pgSQL with format('%I') for every identifier. */
function grantExecute(grant: WorkerTableGrant): string {
  const privileges = grant.privileges.join(', ');
  if (!/^(SELECT|INSERT|UPDATE|DELETE)(, (SELECT|INSERT|UPDATE|DELETE))*$/.test(privileges)) {
    throw new Error('Invalid grant privilege');
  }
  if (!grant.columns) {
    return `  EXECUTE format('GRANT ${privileges} ON public.%I TO %I', ${sqlLiteral(grant.table)}, grantee_name);`;
  }
  // Column grants: every listed privilege applies to the listed columns only.
  const columnList = `(SELECT string_agg(quote_ident(column_name), ', ') FROM unnest(${sqlTextArray(grant.columns)}) AS column_name)`;
  const perPrivilege = grant.privileges.map((privilege) => `${privilege} (%1$s)`).join(', ');
  return `  EXECUTE format('GRANT ${perPrivilege} ON public.%2$I TO %3$I', ${columnList}, ${sqlLiteral(grant.table)}, grantee_name);`;
}

/**
 * One login's whole grant set as a single `DO` block: one statement is one
 * transaction, so a migration that runs while a worker is mid-job never leaves
 * the login between the revoke and the grants. Inside the block every
 * identifier goes through format('%I'); the values come from validated
 * literals.
 *
 * A table-level REVOKE leaves column-level grants in place, so the block also
 * revokes each column the login holds a grant on. Without that, a login moved
 * from `batch=` to a bare entry would keep reading the tick columns.
 */
function workerGrantBlock(login: string, role: BackgroundWorkerRole | undefined): string {
  const grants = [LEDGER_GRANT, ...(role ? WORKER_ROLE_DATA_GRANTS[role] : [])];
  const insertTables = [
    ...new Set(grants.filter((grant) => grant.privileges.includes('INSERT')).map((grant) => grant.table)),
  ];
  const sequenceGrants = insertTables.length
    ? `
  -- Serial and identity columns: the sequences the inserts draw from.
  FOR owned_sequence IN
    SELECT sequence.relname
      FROM pg_depend dependency
      JOIN pg_class sequence ON sequence.oid = dependency.objid AND sequence.relkind = 'S'
      JOIN pg_class owner ON owner.oid = dependency.refobjid
      JOIN pg_namespace namespace ON namespace.oid = owner.relnamespace
     WHERE dependency.deptype IN ('a', 'i')
       AND namespace.nspname = 'public'
       AND owner.relname = ANY(${sqlTextArray(insertTables)})
  LOOP
    EXECUTE format('GRANT USAGE ON SEQUENCE public.%I TO %I', owned_sequence, grantee_name);
  END LOOP;`
    : '';
  return `DO $grants$
DECLARE
  grantee_name text := ${sqlLiteral(login)};
  owned_sequence text;
  granted_column record;
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', grantee_name);
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', grantee_name);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', grantee_name);
  FOR granted_column IN
    SELECT DISTINCT relation.relname AS table_name, attribute.attname AS column_name
      FROM pg_attribute attribute
      JOIN pg_class relation ON relation.oid = attribute.attrelid
      JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      CROSS JOIN LATERAL aclexplode(attribute.attacl) AS privilege
     WHERE namespace.nspname = 'public'
       AND attribute.attacl IS NOT NULL
       AND privilege.grantee = to_regrole(grantee_name)
  LOOP
    EXECUTE format('REVOKE ALL (%I) ON public.%I FROM %I', granted_column.column_name, granted_column.table_name, grantee_name);
  END LOOP;
${grants.map(grantExecute).join('\n')}${sequenceGrants}
END
$grants$`;
}

/** Only the deployment's reserved migration-owner connection may execute this. */
export async function initializeJobQueueSchema(
  database: Parameters<typeof jobQueueTransactionAdapter>[0],
  runtimeRole?: string,
  detectorRole?: string,
  workerRoles: readonly string[] = [],
): Promise<void> {
  const workerLogins = workerRoles.map(parseWorkerLogin);
  for (const role of [runtimeRole, detectorRole]) {
    if (role && !IDENTIFIER.test(role)) {
      throw new Error('Invalid job queue role');
    }
  }
  // A worker login's grants are revoked and rebuilt below; pointed at the
  // runtime or detector login, that would strip the backend's own CRUD.
  for (const { login } of workerLogins) {
    if (login === runtimeRole || login === detectorRole) {
      throw new Error(`Worker login ${login} must not be the runtime or detector role`);
    }
  }
  const adapter = jobQueueTransactionAdapter(database);
  const boss = new PgBoss({ db: adapter, supervise: false, schedule: false });
  boss.on('error', () => {
    /* The awaited startup/DDL operation reports failures. */
  });
  try {
    await boss.start();
    // pg-boss 12.33's scheduler creates this queue at runtime. Pre-create it
    // under the owner so scheduler startup needs DML, never schema CREATE.
    await boss.createQueue('__pgboss__send-it', { partition: false });
    await boss.updateQueue('__pgboss__send-it', { deleteAfterSeconds: CRON_JOB_DELETE_AFTER_SECONDS });
    await boss.createQueue(SPRAY_DETECTION_COMPLETION_QUEUE, {
      partition: false,
      retryLimit: 10,
      retryDelay: 30,
      retryBackoff: true,
    });
    await boss.createQueue('feedback-github-comment', {
      partition: false,
      retryLimit: 20,
      retryDelay: 60,
      retryBackoff: true,
      retryDelayMax: 300,
    });
    await boss.createQueue('feedback-github-issue', {
      partition: false,
      retryLimit: 20,
      retryDelay: 60,
      retryBackoff: true,
      retryDelayMax: 300,
    });
    await boss.createQueue('feedback-github-inbound', {
      partition: false,
      retryLimit: 20,
      retryDelay: 60,
      retryBackoff: true,
      retryDelayMax: 300,
    });
    await boss.createQueue('notification-push-delivery', {
      partition: false,
      retryLimit: 20,
      retryDelay: 60,
      retryBackoff: true,
      retryDelayMax: 300,
    });
    await boss.createQueue(SPRAY_DETECTION_DEAD_QUEUE, { partition: false });
    await boss.createQueue(SPRAY_DETECTION_QUEUE, { partition: false, ...SPRAY_DETECTION_JOB_OPTIONS });
    await boss.updateQueue(SPRAY_DETECTION_QUEUE, SPRAY_DETECTION_JOB_OPTIONS);
    await boss.createQueue(SPRAY_DETECTION_RECONCILE_QUEUE, {
      partition: false,
      policy: 'singleton',
      expireInSeconds: 120,
      deleteAfterSeconds: CRON_JOB_DELETE_AFTER_SECONDS,
    });
    // createQueue leaves an existing queue's options alone, so update the
    // retention when the owner initializes an already-installed queue too.
    await boss.updateQueue(SPRAY_DETECTION_RECONCILE_QUEUE, {
      deleteAfterSeconds: CRON_JOB_DELETE_AFTER_SECONDS,
    });
    await boss.createQueue(POPULAR_BOARD_CONFIGS_REFRESH_QUEUE, {
      partition: false,
      ...POPULAR_BOARD_CONFIGS_REFRESH_QUEUE_OPTIONS,
    });
    const { policy: _popularPolicy, ...mutablePopularOptions } = POPULAR_BOARD_CONFIGS_REFRESH_QUEUE_OPTIONS;
    await boss.updateQueue(POPULAR_BOARD_CONFIGS_REFRESH_QUEUE, mutablePopularOptions);
    await boss.createQueue(CLIMB_POPULARITY_REFRESH_QUEUE, {
      partition: false,
      ...CLIMB_POPULARITY_REFRESH_QUEUE_OPTIONS,
    });
    const { policy: _climbPopularityPolicy, ...mutableClimbPopularityOptions } = CLIMB_POPULARITY_REFRESH_QUEUE_OPTIONS;
    await boss.updateQueue(CLIMB_POPULARITY_REFRESH_QUEUE, mutableClimbPopularityOptions);
    await boss.createQueue(PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE, {
      partition: false,
      ...PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE_OPTIONS,
    });
    const { policy: _playlistGradePolicy, ...mutablePlaylistGradeOptions } =
      PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE_OPTIONS;
    await boss.updateQueue(PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE, mutablePlaylistGradeOptions);
    await boss.createQueue(POSTHOG_PERSON_DELETION_QUEUE, {
      partition: false,
      ...POSTHOG_PERSON_DELETION_QUEUE_OPTIONS,
    });
    await boss.updateQueue(POSTHOG_PERSON_DELETION_QUEUE, POSTHOG_PERSON_DELETION_QUEUE_OPTIONS);
    await boss.createQueue(PARTNER_OAUTH_SWEEP_QUEUE, {
      partition: false,
      ...PARTNER_OAUTH_SWEEP_QUEUE_OPTIONS,
    });
    const { policy: _partnerSweepPolicy, ...mutablePartnerSweepOptions } = PARTNER_OAUTH_SWEEP_QUEUE_OPTIONS;
    await boss.updateQueue(PARTNER_OAUTH_SWEEP_QUEUE, mutablePartnerSweepOptions);
    await boss.createQueue(DIRECTORY_REPORT_SWEEP_QUEUE, {
      partition: false,
      ...DIRECTORY_REPORT_SWEEP_QUEUE_OPTIONS,
    });
    const { policy: _directorySweepPolicy, ...mutableDirectorySweepOptions } = DIRECTORY_REPORT_SWEEP_QUEUE_OPTIONS;
    await boss.updateQueue(DIRECTORY_REPORT_SWEEP_QUEUE, mutableDirectorySweepOptions);
    await boss.createQueue(PARTNER_CONNECTION_NOTICES_QUEUE, {
      partition: false,
      ...PARTNER_CONNECTION_NOTICES_OPTIONS,
    });
    const { policy: _connectionNoticePolicy, ...mutableNoticeOptions } = PARTNER_CONNECTION_NOTICES_OPTIONS;
    await boss.updateQueue(PARTNER_CONNECTION_NOTICES_QUEUE, mutableNoticeOptions);
    for (const queue of [APP_WORKOUT_EXPIRY_QUEUE, SESSION_INACTIVITY_QUEUE, PARTNER_WEBHOOK_MAINTENANCE_QUEUE]) {
      await boss.createQueue(queue, {
        partition: false,
        policy: 'exclusive',
        expireInSeconds: 300,
        retryLimit: 2,
        retryDelay: 60,
      });
      await boss.updateQueue(queue, { expireInSeconds: 300, retryLimit: 2, retryDelay: 60 });
    }
    const webhookDeliveryOptions = {
      retryLimit: 9,
      retryDelay: 120,
      retryBackoff: true,
      retryDelayMax: 32_000,
      expireInSeconds: 30,
    };
    await boss.createQueue(PARTNER_WEBHOOK_DELIVERY_QUEUE, { partition: false, ...webhookDeliveryOptions });
    await boss.updateQueue(PARTNER_WEBHOOK_DELIVERY_QUEUE, webhookDeliveryOptions);
    // Family queues are stately. A queue created under an earlier policy keeps
    // it (pg-boss cannot change a policy), which is why these are new names
    // rather than the retired `background-probe-<role>` queues.
    const { policy: _familyPolicy, ...mutableFamilyOptions } = BACKGROUND_JOB_QUEUE_OPTIONS;
    for (const queue of Object.values(BACKGROUND_JOB_QUEUES)) {
      await boss.createQueue(queue, { partition: false, ...BACKGROUND_JOB_QUEUE_OPTIONS });
      await boss.updateQueue(queue, mutableFamilyOptions);
    }
    await boss.createQueue(BACKGROUND_SCHEDULE_QUEUE, { partition: false, ...BACKGROUND_SCHEDULE_QUEUE_OPTIONS });
    const { policy: _schedulePolicy, ...mutableScheduleOptions } = BACKGROUND_SCHEDULE_QUEUE_OPTIONS;
    await boss.updateQueue(BACKGROUND_SCHEDULE_QUEUE, mutableScheduleOptions);
    // The reconcile pass has always run under a 120 s lease; keep it.
    const reconcileOptions = {
      ...BACKGROUND_JOB_QUEUE_OPTIONS,
      expireInSeconds: 120,
      policy: 'singleton' as const,
      deleteAfterSeconds: CRON_JOB_DELETE_AFTER_SECONDS,
    };
    await boss.createQueue(BACKGROUND_JOB_RECONCILE_QUEUE, { partition: false, ...reconcileOptions });
    const { policy: _reconcilePolicy, ...mutableReconcileOptions } = reconcileOptions;
    await boss.updateQueue(BACKGROUND_JOB_RECONCILE_QUEUE, mutableReconcileOptions);
    for (const role of [runtimeRole, detectorRole, ...workerLogins.map(({ login }) => login)]) {
      if (!role) {
        continue;
      }
      // Identifiers were validated above. No database/schema CREATE or ownership.
      await adapter.executeSql(`GRANT USAGE ON SCHEMA pgboss TO "${role}"`);
      await adapter.executeSql(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO "${role}"`);
      await adapter.executeSql(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO "${role}"`);
      await adapter.executeSql(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO "${role}"`);
    }
    // Restricted worker logins are pre-provisioned by operators. This source
    // runs only in the deployment migrator, never at worker startup.
    // The lists are authoritative: revoke first, so a table dropped from a
    // role's list (or a login moved to another role) loses its grant here.
    for (const { login, role } of workerLogins) {
      await adapter.executeSql(workerGrantBlock(login, role));
    }
    if (detectorRole) {
      await adapter.executeSql(`GRANT USAGE ON SCHEMA public TO "${detectorRole}"`);
      await adapter.executeSql(`GRANT USAGE ON TYPE public.spray_detection_status TO "${detectorRole}"`);
      await adapter.executeSql(
        `GRANT SELECT ON public.spray_walls, public.spray_wall_versions, public.user_boards TO "${detectorRole}"`,
      );
      await adapter.executeSql(`GRANT SELECT, UPDATE ON public.spray_wall_detections TO "${detectorRole}"`);
    }
  } finally {
    await boss.stop({ graceful: true, close: false });
  }
}
