// worker-db must be imported first: it rewrites DATABASE_URL at module-load
// time, before any other import can materialise db/client against the template DB.
import { getWorkerDatabaseUrl, setupWorkerDatabase } from './worker-db';

// Sync tests write rows and pull them back immediately; the production
// stability window (rows younger than N seconds are deferred to the next pull)
// would hide every fixture. Must be set before sync/queries.ts is imported.
process.env.SYNC_STABILITY_WINDOW_SECONDS = '0';
// Test the pre-rollout defaults even in a developer shell configured for a
// later phase. Rollout tests opt into each phase explicitly with vi.stubEnv.
delete process.env.LOGBOOK_CLIENT_ROLLOUT_AT;
delete process.env.BOARDSESH_PUBLIC_BETA;
// Stable test-only key for opaque authenticated session participant IDs.
process.env.NEXTAUTH_SECRET ??= 'boardsesh-test-session-identity-secret';
// Stable test-only HMAC key for a staged deleted account's address digest.
process.env.CURRENT_STORE_DELETED_EMAIL_KEY ??= 'boardsesh-test-deleted-email-digest-key';
import { beforeAll, beforeEach, afterAll } from 'vite-plus/test';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { roomManager } from '../services/room-manager';
import { resetAllRateLimits } from '../utils/rate-limiter';

// migrationClient is assigned as soon as we open a connection, so afterAll can
// always close it even if the subsequent TRUNCATE/seed throws (which would
// leave dbAvailable=false but still leak the socket).
let migrationClient: ReturnType<typeof postgres> | undefined;
let db: ReturnType<typeof drizzle>;
let dbAvailable = false;

// Tables the per-file beforeAll resets so each file starts on a clean slate.
// Order doesn't matter — TRUNCATE ... CASCADE handles FK edges.
const TABLES_TO_RESET = [
  'activity_push_tokens',
  'board_session_queues',
  'board_session_participants',
  'board_sessions',
  'boardsesh_ticks',
  'board_climb_holds',
  'board_climb_stats',
  'board_climb_stats_history',
  'board_benchmark_marks',
  'board_climb_trending',
  'board_climb_ascent_days',
  'board_climb_trending_runs',
  'board_shared_syncs',
  'board_climbs',
  'board_leds',
  'board_placements',
  'board_holes',
  'board_product_sizes_layouts_sets',
  'board_product_sizes',
  'board_layouts',
  'board_placement_roles',
  'board_sets',
  'board_products',
  'board_difficulty_grades',
  'esp32_controllers',
  'user_climb_percentiles',
  'user_board_mappings',
  'aurora_credentials',
  'mobile_refresh_tokens',
  'integration_credentials',
  'integration_exports',
  'sync_deletions',
  'logbook_changes',
  'logbook_session_changes',
  'logbook_snapshot_session_chunks',
  'logbook_snapshot_chunks',
  'logbook_snapshots',
  'climb_classic_status',
  'climb_community_status',
  'proposal_votes',
  'climb_proposals',
  'cnc_art_assets',
  'cnc_stripe_events',
  'cnc_orders',
  'users',
];

beforeAll(async () => {
  try {
    // Ensure this worker's dedicated DB + schema exist. Idempotent, cached per-process.
    await setupWorkerDatabase();

    migrationClient = postgres(getWorkerDatabaseUrl(), { max: 1, onnotice: () => {} });
    db = drizzle(migrationClient, { schema });

    await migrationClient.unsafe(
      `TRUNCATE TABLE ${TABLES_TO_RESET.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
    await migrationClient.unsafe(
      `INSERT INTO "users" (id, email, name, created_at, updated_at)
       VALUES ('user-123', 'user-123@test.com', 'Test User 123', now(), now())
       ON CONFLICT (id) DO NOTHING`,
    );
    dbAvailable = true;
  } catch (error) {
    if (process.env.SKIP_TEST_INFRA === '1') {
      console.warn('[setup] Test database unreachable (SKIP_TEST_INFRA=1) — DB-dependent tests will fail.');
      return;
    }
    throw new Error(
      `[setup] Cannot initialise worker database.\n` +
        `Original error: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
});

beforeEach(async () => {
  // Reset room manager state
  roomManager.reset();

  // Reset rate limiter to prevent state leaking between tests
  resetAllRateLimits();

  // Only clear tables if the database is available
  if (dbAvailable && db) {
    // Clear all tables in correct order (respect foreign keys)
    await db.execute(sql`TRUNCATE TABLE board_session_queues CASCADE`);
    await db.execute(sql`TRUNCATE TABLE board_session_participants CASCADE`);
    await db.execute(sql`TRUNCATE TABLE board_sessions CASCADE`);
  }
});

afterAll(async () => {
  if (migrationClient) {
    await migrationClient.end();
  }
});
