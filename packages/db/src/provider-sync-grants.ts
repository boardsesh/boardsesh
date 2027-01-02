/**
 * The data grants of the two provider sync roles, `interactive-import` and
 * `routine-provider` (docs/backend/background-workers.md). The migrator applies
 * them through `WORKER_ROLE_DATA_GRANTS` in job-queue-schema.ts.
 */
import type { TablePrivilege, WorkerTableGrant } from './job-queue-schema';

/**
 * What the stats recompute reads for the spray climbers'-vote grade (#5971,
 * `climb-stats/climber-vote-grade.ts`): the approved community grade at the
 * key and the board's grade scale it is matched against. Every role that runs
 * the recompute needs it. The recompute only names these tables when a key is
 * a spray key, so a Kilter or Aurora recompute keeps working on a worker that
 * starts before the migrator has granted them.
 */
export const RECOMPUTE_VOTE_GRADE_GRANTS: readonly WorkerTableGrant[] = [
  {
    table: 'climb_community_status',
    privileges: ['SELECT'],
    columns: ['board_type', 'climb_uuid', 'angle', 'community_grade'],
  },
  { table: 'board_difficulty_grades', privileges: ['SELECT'], columns: ['board_type', 'difficulty', 'boulder_name'] },
];

const PROVIDER_SYNC_WRITE: readonly TablePrivilege[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];

/**
 * What grouping imported ticks into inferred sessions reads and writes
 * (`reconcileImportedTicks`, `@boardsesh/db/queries/sessions/inferred`), on top
 * of the logbook grant below. It mints, re-dates and drops `origin = 'inferred'`
 * sessions with their privacy rows; a merge moves the losing session's votes and
 * comments onto the survivor, and an emptied session's social rows go with it.
 * The vote move fires `update_vote_counts()` as the caller, hence vote_counts
 * and the feed_items read. Nothing here names who wrote a comment beyond its
 * author id, and no comment body or session name is readable.
 */
const INFERRED_SESSION_GRANTS: readonly WorkerTableGrant[] = [
  {
    table: 'board_sessions',
    privileges: ['SELECT'],
    columns: ['id', 'origin', 'anchor_tick_id', 'user_edited', 'is_public'],
  },
  { table: 'board_sessions', privileges: ['INSERT', 'DELETE'] },
  {
    table: 'board_sessions',
    privileges: ['UPDATE'],
    columns: ['started_at', 'ended_at', 'last_activity', 'is_public'],
  },
  { table: 'board_session_participants', privileges: ['SELECT'], columns: ['session_id', 'user_id'] },
  // The session audience: the reconciler reads whole rows and writes the audience.
  { table: 'resource_privacy', privileges: ['SELECT', 'INSERT'] },
  { table: 'resource_privacy', privileges: ['UPDATE'], columns: ['audience', 'inherit_followers'] },
  { table: 'resource_grants', privileges: ['SELECT', 'INSERT'] },
  { table: 'resource_grants', privileges: ['UPDATE'], columns: ['status'] },
  // A new session takes the climber's default session audience.
  { table: 'user_profiles', privileges: ['SELECT'], columns: ['is_private', 'default_session_audience'] },
  // A comment on a non-public losing session stays visible to its author only.
  { table: 'content_privacy', privileges: ['SELECT'], columns: ['entity_type', 'entity_id'] },
  { table: 'content_privacy', privileges: ['INSERT'] },
  { table: 'content_privacy', privileges: ['UPDATE'], columns: ['audience', 'public_consent_revision', 'updated_at'] },
  { table: 'comments', privileges: ['SELECT'], columns: ['uuid', 'user_id', 'entity_type', 'entity_id'] },
  { table: 'comments', privileges: ['UPDATE'], columns: ['entity_id'] },
  { table: 'comments', privileges: ['DELETE'] },
  { table: 'votes', privileges: ['SELECT'], columns: ['entity_type', 'entity_id', 'value'] },
  { table: 'votes', privileges: ['UPDATE'], columns: ['entity_id'] },
  { table: 'votes', privileges: ['DELETE'] },
  // Public tallies; the trigger's upsert reads its EXCLUDED values back.
  { table: 'vote_counts', privileges: ['SELECT', 'INSERT', 'DELETE'] },
  { table: 'vote_counts', privileges: ['UPDATE'], columns: ['upvotes', 'downvotes', 'score', 'hot_score'] },
  { table: 'feed_items', privileges: ['SELECT'], columns: ['entity_type', 'entity_id', 'created_at'] },
];

/**
 * What syncing one climber's Aurora or Kilter account reads and writes: the
 * credential bookkeeping and fences, then everything the two user-sync
 * appliers touch (`apply-user-logbook.ts`, aurora `user-sync.ts`, kilter
 * `user-sync.ts`, the stats recompute they both call, and the inferred-session
 * grouping after each write).
 */
export const PROVIDER_SYNC_GRANTS: readonly WorkerTableGrant[] = [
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
  { table: 'user_deleted_upstream_ticks', privileges: ['SELECT'] },
  // Written by the boardsesh_ticks and playlist* delete triggers (offline sync tombstones).
  { table: 'sync_deletions', privileges: ['INSERT'] },
  // The stats keys a page or flush still owes a recompute: marked (upsert) in
  // the page transaction, locked, recomputed and deleted in the batch after it.
  { table: 'climb_stats_recompute_pending', privileges: PROVIDER_SYNC_WRITE },
  // When the climber's first imported tick of a brand landed: read, and written
  // once where unset, before an applier moves an imported row (`lockUserTicksForImport`).
  // Nothing else of the row: the arrival push and replay marks are the backend's.
  { table: 'user_logbook_imports', privileges: ['SELECT'], columns: ['user_id', 'board_type', 'first_imported_at'] },
  { table: 'user_logbook_imports', privileges: ['INSERT'], columns: ['user_id', 'board_type', 'first_imported_at'] },
  { table: 'user_logbook_imports', privileges: ['UPDATE'], columns: ['first_imported_at', 'updated_at'] },
  ...RECOMPUTE_VOTE_GRADE_GRANTS,
  ...INFERRED_SESSION_GRANTS,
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
export const ROUTINE_PROVIDER_EXTRA_GRANTS: readonly WorkerTableGrant[] = [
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
  // Kilter replaces a climb's hold rows atomically on edits and draft publication.
  { table: 'board_climb_holds', privileges: PROVIDER_SYNC_WRITE },
  // A shared-sync batch that changes beta on a climb asks the contribution
  // points worker to replan its beta (#8409, `upsertBetaLinks`): an upsert of
  // one `beta:<board>:<climb>` key per changed climb that bumps
  // `seq` on conflict. The conflict target and EXCLUDED.reason need SELECT;
  // the owned `seq` sequence gets USAGE with the INSERT. Nothing else of the
  // ledger is readable.
  { table: 'contribution_dirty', privileges: ['SELECT'], columns: ['group_key', 'reason'] },
  { table: 'contribution_dirty', privileges: ['INSERT'], columns: ['group_key', 'seq', 'reason'] },
  { table: 'contribution_dirty', privileges: ['UPDATE'], columns: ['seq', 'reason'] },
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
