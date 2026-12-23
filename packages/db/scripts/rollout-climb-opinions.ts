import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { RolloutError } from '../src/queries/climb-opinion-rollout';
import { opinionStage, runOpinionStage } from '../src/queries/climb-opinions/live-rollout';
import { scriptDatabaseConnectionOptions } from './db-connection';
import { assertExpectedDirectEndpoint } from './direct-database-guard';

async function main() {
  const stage = opinionStage(process.env.OPINION_STAGE);
  const revision = process.env.GITHUB_SHA;
  if (!revision || !/^[0-9a-f]{40}$/.test(revision)) {
    throw new RolloutError('Require a reviewed workflow commit for live checkpoints.');
  }
  const url = process.env.OPINION_DATABASE_URL;
  if (!url) {
    throw new RolloutError('Missing production runtime connection.');
  }
  try {
    assertExpectedDirectEndpoint(url, process.env.DATABASE_DIRECT_ENDPOINT ?? '');
  } catch {
    throw new RolloutError('Check the direct runtime endpoint against the Production endpoint pin.');
  }

  // A lost connection can hide the server timeout from this dedicated process.
  // Refresh on query dispatch without retaining SQL or parameters.
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const resetWatchdog = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      console.error('No database progress for 90 seconds. Check deployment health before resuming.');
      process.exit(1);
    }, 90_000);
  };
  const client = postgres(url, {
    ...scriptDatabaseConnectionOptions(url),
    prepare: false,
    onnotice: () => {},
    debug: resetWatchdog,
    connection: {
      application_name: 'climb-opinion-rollout',
      lock_timeout: 1_000,
      statement_timeout: 5_000,
      // Leave headroom for a live tick waiting up to five seconds for the same account lock.
      transaction_timeout: 4_000,
    },
  });
  try {
    resetWatchdog();
    const [target] = await client`
      SELECT current_database() = 'railway' AND session_user = 'boardsesh_runtime'
        AND current_user = session_user AND NOT pg_is_in_recovery()
        AND current_setting('transaction_read_only') = 'off'
        AND current_schema() = 'public' AS trusted,
        current_setting('lock_timeout')::interval = interval '1 second'
        AND current_setting('statement_timeout')::interval = interval '5 seconds'
        AND current_setting('transaction_timeout')::interval = interval '4 seconds' AS bounded`;
    if (!target?.trusted) {
      throw new RolloutError('Require the production runtime role on the expected writable database.');
    }
    if (!target.bounded) {
      throw new RolloutError('Require the live lock, statement and transaction limits before starting.');
    }
    const [schema] = await client`
      SELECT count(*) = 4 AS ready
      FROM pg_index
      WHERE indrelid = 'public.board_climb_ratings'::regclass AND indisvalid AND indisready
        AND indexrelid IN (
          to_regclass('public.board_climb_ratings_sync_cursor_idx'),
          to_regclass('public.board_climb_ratings_star_source_idx'),
          to_regclass('public.board_climb_ratings_grade_source_idx'),
          to_regclass('public.board_climb_ratings_personal_idx')
        )`;
    if (!schema?.ready) {
      throw new RolloutError('Verify all four opinion indexes before dispatching the rollout.');
    }
    await client`SELECT boardsesh_quality_sum, boardsesh_quality_count, boardsesh_difficulty_sum,
      boardsesh_difficulty_count FROM public.board_climb_stats LIMIT 0`;
    await client`SELECT opinion_managed FROM public.boardsesh_ticks LIMIT 0`;
    await client`SELECT rating_updated_at, difficulty_updated_at, rating_origin, difficulty_origin,
      difficulty, difficulty_status, difficulty_board_id, rating_kilter_id, difficulty_kilter_id,
      kilter_created_at, kilter_source_checked, rating_tick_uuid, difficulty_tick_uuid
      FROM public.board_climb_ratings LIMIT 0`;

    // Scope the query mode to this process. Service configuration stays with the deployment owners.
    process.env.BOARDSESH_CLIMB_OPINIONS = stage === 'rebuild' ? 'read' : 'write';
    await runOpinionStage(drizzle(client), stage, (message) => console.log(message), { revision });
  } finally {
    clearTimeout(watchdog);
    await client.end({ timeout: 5 });
  }
}

void main().catch((error: unknown) => {
  // Database errors and URLs can contain credentials, SQL, and private account or climb keys.
  console.error(
    error instanceof RolloutError
      ? error.message
      : 'Rollout stopped. Check deployment health and investigate before retrying.',
  );
  process.exitCode = 1;
});
