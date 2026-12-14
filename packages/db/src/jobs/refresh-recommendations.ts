/**
 * Nightly recommendations refresh.
 *
 *   1. Recompute `board_setter_stats` from the catalog (setter popularity prior).
 *   2. Mine PostHog `Climb Sent to Board Success` into `board_climb_send_stats`
 *      (the Boardsesh "trending" signal). Skipped, with a warning, without a key.
 *   3. Regenerate the public per-board cohort playlists ("Crowd Favorites ·
 *      MoonBoard 2016 @ 40°"-style; the table is `./cohort-playlists`).
 *   4. Take the weekly `board_climb_stats_history` snapshot for the boards no
 *      sync daemon snapshots.
 *   5. Diff every board's official benchmarks into `board_benchmark_marks`
 *      (`refreshBenchmarkMarks`), then rebuild the Boardsesh-made "New
 *      benchmarks" playlists from it (`refreshNewBenchmarkPlaylists`). See
 *      docs/data/new-benchmarks.md.
 *
 * Callers: the CLI `packages/db/scripts/refresh-recommendations.ts` and the
 * batch worker's `refresh-recommendations` family (docs/backend/background-workers.md).
 * Reads go through `db`; every write batch goes through `transact`; the PostHog
 * request goes through neither, so no transaction is ever held open across it.
 *
 * Idempotent: setter/send stats upsert in place; cohort playlists upsert by a
 * deterministic `generated_recommendation` key and have their climbs replaced;
 * the benchmark diff plans nothing on a second run.
 */
import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import { getSizeFullnessTiers } from '@boardsesh/board-constants/size-comparison';
import { playlists, playlistClimbs, playlistOwnership } from '../schema/app/playlists';
import { boardClimbs } from '../schema/boards/unified';
import { boardClimbSendStats } from '../schema/app/recommendation-stats';
import { buildRecomputeSetterStatsSql, buildRecommendationRefsSql } from '../queries/recommendations';
import { rowsOf } from '../queries/util/rows';
import { snapshotClimbStatsHistoryIfDue } from '../queries/climb-stats';
import { refreshPlaylistGradeSummariesFor } from '../queries/playlists/grade-summaries';
import { ensureJobSystemUser } from './system-user';
import {
  COHORT_SIZE,
  COHORT_VARIANTS,
  COHORTS,
  cohortKey,
  cohortPlaylistName,
  cohortTarget,
  type Cohort,
  type CohortVariant,
} from './cohort-playlists';
import { refreshBenchmarkMarks, type BenchmarkMarksBoardResult } from './benchmark-marks';
import { planNewBenchmarkPlaylistWrites, type NewBenchmarkPlaylistsResult } from './new-benchmark-playlists';
import { RECOMMENDATIONS_USER_ID } from '../queries/system-accounts';
import { defaultTransact, type JobDatabase, type JobLogger, type JobRunOptions, type JobTransact } from './types';

const SYSTEM_USER_ID = RECOMMENDATIONS_USER_ID;
const FRESH_WINDOW_DAYS = 365;
/** A hung PostHog query must not eat the job's lease. */
const POSTHOG_TIMEOUT_MS = 60_000;

// Weekly board_climb_stats_history catch-all for boards the sync daemons don't
// snapshot: MoonBoard (no periodic sync daemon at all — it froze with no writer
// since March), Woods (a code-driven board with no upstream API to sync from —
// its catalog arrives through the one-off importer) and Touchstone (an Aurora
// board with no linked user credential, so the aurora daemon's shared sync —
// which the snapshot rides — never runs for it). Each call is gated by the same
// 7-day per-board watermark, so a board the daemons already snapshotted this
// week is a no-op here.
const HISTORY_CATCHUP_BOARDS = ['moonboard', 'woods', 'touchstone'];

/** PostHog project access. The project ID and host are not secrets; the key is. */
export type PosthogQueryConfig = { apiKey: string; projectId: string; host: string };

export const POSTHOG_DEFAULT_PROJECT_ID = '412845';
export const POSTHOG_DEFAULT_HOST = 'https://us.posthog.com';

/**
 * Resolve the PostHog config from an environment. Undefined without a key: the
 * key is the real gate. The project ID is defaulted so a missing variable can't
 * silently leave the boost stale.
 */
export function posthogConfigFromEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): PosthogQueryConfig | undefined {
  const apiKey = environment.POSTHOG_PERSONAL_API_KEY;
  if (!apiKey) {
    return undefined;
  }
  return {
    apiKey,
    projectId: environment.POSTHOG_PROJECT_ID || POSTHOG_DEFAULT_PROJECT_ID,
    host: environment.POSTHOG_HOST || POSTHOG_DEFAULT_HOST,
  };
}

export type RefreshRecommendationsOptions = JobRunOptions & {
  /** Omit to skip the send-stats refresh (logged as a warning). */
  posthog?: PosthogQueryConfig;
  /** The run's clock, for the benchmark diff's dates. Default: now. */
  now?: Date;
};

export type SendStatsOutcome =
  | { status: 'skipped'; reason: 'no-api-key' | 'query-failed' }
  | { status: 'rebuilt'; rows: number; ambiguous: number };

export type RefreshRecommendationsResult = {
  sendStats: SendStatsOutcome;
  playlists: Array<{ name: string; count: number; skipped: boolean }>;
  history: Array<{ board: string; written: number; skipped: boolean }>;
  benchmarkMarks: BenchmarkMarksBoardResult[];
  newBenchmarkPlaylists: NewBenchmarkPlaylistsResult;
};

const SEND_STATS_HOGQL = `
    SELECT properties.climbUuid AS climb_uuid,
           countIf(timestamp > now() - INTERVAL 30 DAY) AS sends_30d,
           count(DISTINCT if(timestamp > now() - INTERVAL 30 DAY, person_id, NULL)) AS senders_30d,
           count() AS sends_90d,
           max(timestamp) AS last_sent_at
    FROM events
    WHERE event = 'Climb Sent to Board Success'
      AND timestamp > now() - INTERVAL 90 DAY
      AND properties.climbUuid IS NOT NULL
    GROUP BY climb_uuid
  `;

/**
 * Mine PostHog for per-climb send counts and rebuild `board_climb_send_stats`.
 * board_type is resolved from `board_climbs` (the event only carries climbUuid),
 * so a climb's send count lands on the right board.
 */
async function refreshSendStats(
  db: JobDatabase,
  transact: JobTransact,
  signal: AbortSignal,
  log: JobLogger,
  posthog: PosthogQueryConfig | undefined,
): Promise<SendStatsOutcome> {
  if (!posthog) {
    // This silently skipped on EVERY scheduled run for months: the key was empty
    // in the environment the job ran under, and a green run hid it. Warn so the
    // degradation is impossible to miss; setting the key is the actual fix.
    log.warn(
      'POSTHOG_PERSONAL_API_KEY is not set — board_climb_send_stats was NOT refreshed and the recommendation send-boost stays neutral. Set POSTHOG_PERSONAL_API_KEY to enable it.',
      { title: 'send-stats skipped' },
    );
    return { status: 'skipped', reason: 'no-api-key' };
  }

  log.info('[recs] querying PostHog for send stats…');
  const response = await fetch(`${posthog.host}/api/projects/${posthog.projectId}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${posthog.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query: SEND_STATS_HOGQL } }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(POSTHOG_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    // Release the connection; the body is an error page we do not log.
    await response.body?.cancel();
    log.warn(`[recs] PostHog query failed (${response.status}) — skipping send stats.`, {
      title: 'send-stats skipped',
    });
    return { status: 'skipped', reason: 'query-failed' };
  }
  const payload = (await response.json()) as { results?: unknown[][] };
  const results = payload.results ?? [];
  log.info(`[recs] PostHog returned ${results.length} climbs with sends.`);

  // [climb_uuid, sends_30d, senders_30d, sends_90d, last_sent_at]
  const byUuid = new Map<string, { s30: number; u30: number; s90: number; last: string | null }>();
  for (const row of results) {
    const uuid = String(row[0]);
    if (!uuid) {
      continue;
    }
    const [, sends30d, senders30d, sends90d, lastSentAt] = row;
    byUuid.set(uuid, {
      s30: Number(sends30d ?? 0),
      u30: Number(senders30d ?? 0),
      s90: Number(sends90d ?? 0),
      // HogQL returns the timestamp as an ISO string.
      last: typeof lastSentAt === 'string' && lastSentAt ? lastSentAt : null,
    });
  }

  // Resolve board_type per climb from our catalog (batched). A UUID that maps to
  // more than one board_type is ambiguous (cross-board collision) — skip it
  // rather than assign the boost to a nondeterministic board.
  const uuids = [...byUuid.keys()];
  const boardTypesByUuid = new Map<string, Set<string>>();
  for (let start = 0; start < uuids.length; start += 1000) {
    signal.throwIfAborted();
    const batch = uuids.slice(start, start + 1000);
    // A drizzle builder, not raw SQL: `= ANY(${batch})` expands the array into
    // a row constructor and fails for any batch of two or more UUIDs.
    const rows = await db
      .select({ uuid: boardClimbs.uuid, boardType: boardClimbs.boardType })
      .from(boardClimbs)
      .where(inArray(boardClimbs.uuid, batch));
    for (const row of rows) {
      const boardTypes = boardTypesByUuid.get(row.uuid) ?? new Set<string>();
      boardTypes.add(row.boardType);
      boardTypesByUuid.set(row.uuid, boardTypes);
    }
  }

  let ambiguous = 0;
  const values = [...byUuid.entries()]
    .map(([uuid, counts]) => {
      const types = boardTypesByUuid.get(uuid);
      if (!types || types.size !== 1) {
        if (types && types.size > 1) {
          ambiguous += 1;
        }
        return null;
      }
      return {
        boardType: [...types][0],
        climbUuid: uuid,
        sendCount30d: counts.s30,
        senderCount30d: counts.u30,
        sendCount90d: counts.s90,
        lastSentAt: counts.last,
      };
    })
    .filter((value): value is NonNullable<typeof value> => value !== null);

  // Full rebuild in one transaction: delete-all then insert. This expires rows
  // that dropped out of the 90-day window (a stale boost must not linger) and
  // gives readers an atomic swap. A successful-but-empty PostHog result clears
  // the table; a failed query returned earlier without touching it.
  await transact(async (transaction) => {
    await transaction.delete(boardClimbSendStats);
    for (let start = 0; start < values.length; start += 500) {
      await transaction.insert(boardClimbSendStats).values(values.slice(start, start + 500));
    }
  });
  log.info(`[recs] rebuilt ${values.length} send-stat rows (${ambiguous} ambiguous UUIDs skipped).`);
  return { status: 'rebuilt', rows: values.length, ambiguous };
}

/**
 * A bounded description of a failed band recompute: the error's class (the
 * driver's, under drizzle's wrapper) and its SQLSTATE. Drizzle puts the whole
 * statement and its parameters in `message`, which a job log must never carry
 * (`JobLogger`), so the message is never read.
 */
export function describeBandFailure(error: unknown): string {
  const cause: unknown = error instanceof Error && error.cause !== undefined ? error.cause : error;
  const resolveName = () => {
    if (cause instanceof Error) {
      return cause.constructor.name;
    }
    if (error instanceof Error) {
      return error.constructor.name;
    }
    return 'unknown error' as const;
  };
  const name = resolveName();
  const resolveCode = () => {
    if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
      return cause.code;
    }
    return 'none' as const;
  };
  const code = resolveCode();
  return `${name}, SQLSTATE ${code}`;
}

/** How long a cohort band recompute waits for its playlist's lock before leaving the band to the daily job. */
const BAND_LOCK_TIMEOUT = '5s';

/**
 * Recompute a rewritten cohort playlist's grade band inside its climb-swap
 * transaction, so it never shows yesterday's band or misses a grade filter
 * until the daily grade-summary job runs.
 *
 * Runs in its own savepoint with a bounded lock wait (the fenced transaction
 * also holds the run's ledger row, which the heartbeat needs). If anything in
 * it fails, the savepoint rolls back alone, taking the lock_timeout with it,
 * the swap still commits, and the daily job repairs the band. A band must
 * never cost the playlists.
 */
export async function refreshCohortPlaylistBand(
  transaction: JobDatabase,
  playlistId: bigint,
  name: string,
  log: JobLogger,
): Promise<void> {
  try {
    await transaction.transaction(async (savepoint) => {
      await savepoint.execute(sql.raw(`SET LOCAL lock_timeout = '${BAND_LOCK_TIMEOUT}'`));
      await refreshPlaylistGradeSummariesFor(savepoint, [playlistId]);
      // A released savepoint keeps a SET LOCAL until commit; put it back so
      // nothing after this step inherits the bounded wait.
      await savepoint.execute(sql`SET LOCAL lock_timeout TO DEFAULT`);
    });
  } catch (error) {
    log.warn(
      `[recs]   grade band for ${name} not refreshed (${describeBandFailure(error)}); the daily grade-summary job will repair it`,
      { title: 'grade band skipped' },
    );
  }
}

/** One Boardsesh-made playlist as it should stand after the write. */
type GeneratedPlaylistSpec = {
  /** The `generated_recommendation` key the upsert conflicts on. */
  key: string;
  boardType: string;
  layoutId: number;
  name: string;
  color: string;
  icon: string;
  /** In position order. Never empty: callers skip rather than publish an empty playlist. */
  climbs: ReadonlyArray<{ climbUuid: string; angle: number }>;
};

/**
 * Upsert a Boardsesh-made playlist (a cohort list or a new-benchmarks list) by
 * its key and atomically swap its climbs inside the caller's transaction: a
 * crash mid-swap must never leave a published playlist empty. Owned by the
 * recommendations system user, whose public name is "Boardsesh". Then
 * recompute its grade band (`refreshCohortPlaylistBand`).
 */
async function writeGeneratedPlaylist(
  transaction: JobDatabase,
  spec: GeneratedPlaylistSpec,
  log: JobLogger,
): Promise<void> {
  const { key, boardType, layoutId, name, color, icon, climbs } = spec;
  const inserted = await transaction
    .insert(playlists)
    .values({
      uuid: randomUUID(),
      boardType,
      layoutId,
      name,
      description: null,
      isPublic: true,
      color,
      icon,
      generatedRecommendation: key,
    })
    .onConflictDoUpdate({
      target: playlists.generatedRecommendation,
      set: { name, color, icon, isPublic: true, updatedAt: new Date() },
    })
    .returning({ id: playlists.id });

  const playlistId = inserted[0].id;

  await transaction
    .insert(playlistOwnership)
    .values({ playlistId, userId: SYSTEM_USER_ID, role: 'owner' })
    .onConflictDoNothing();

  await transaction.delete(playlistClimbs).where(eq(playlistClimbs.playlistId, playlistId));
  await transaction.insert(playlistClimbs).values(
    climbs.map((climb, index) => ({
      playlistId,
      climbUuid: climb.climbUuid,
      angle: climb.angle,
      position: index,
    })),
  );

  await refreshCohortPlaylistBand(transaction, playlistId, name, log);
}

async function upsertCohortPlaylist(
  db: JobDatabase,
  transact: JobTransact,
  cohort: Cohort,
  variant: CohortVariant,
  log: JobLogger,
): Promise<{ name: string; count: number; skipped: boolean }> {
  const target = cohortTarget(cohort);
  const tiers = getSizeFullnessTiers(cohort.boardType, cohort.sizeId);
  const refs = rowsOf<{ climb_uuid: string }>(
    await db.execute(
      buildRecommendationRefsSql(
        {
          type: variant.type,
          target,
          shorterSizeIds: tiers.shorterSizeIds,
          narrowerSameHeightSizeIds: tiers.narrowerSameHeightSizeIds,
          gradeBand: null,
          excludeUserId: null,
          freshWindowDays: FRESH_WINDOW_DAYS,
        },
        0,
        COHORT_SIZE,
      ),
    ),
  );

  const name = cohortPlaylistName(variant.label, cohort);

  // Never publish (or empty) a public playlist with zero climbs — a bad
  // threshold, missing stats, or a Fresh date issue must keep the previous
  // playlist intact rather than wipe it. Skip and let the job log it.
  if (refs.length === 0) {
    return { name, count: 0, skipped: true };
  }

  const key = cohortKey(cohort, variant);

  await transact((transaction) =>
    writeGeneratedPlaylist(
      transaction,
      {
        key,
        boardType: cohort.boardType,
        layoutId: cohort.layoutId,
        name,
        color: variant.color,
        icon: variant.icon,
        climbs: refs.map((ref) => ({ climbUuid: ref.climb_uuid, angle: cohort.angle })),
      },
      log,
    ),
  );

  return { name, count: refs.length, skipped: false };
}

/**
 * Build, refresh or unpublish the new-benchmarks playlists, one transaction per
 * playlist, through the same writer as the cohort lists. Unpublish, never
 * delete: a list comes back if its layout gets marks again.
 */
async function refreshNewBenchmarkPlaylists(
  db: JobDatabase,
  transact: JobTransact,
  signal: AbortSignal,
  log: JobLogger,
): Promise<NewBenchmarkPlaylistsResult> {
  const plan = await planNewBenchmarkPlaylistWrites(db);
  const written: NewBenchmarkPlaylistsResult['written'] = [];
  for (const write of plan.writes) {
    signal.throwIfAborted();
    await transact((transaction) => writeGeneratedPlaylist(transaction, write.spec, log));
    written.push({ name: write.spec.name, count: write.spec.climbs.length });
    log.info(`[recs]   ${write.spec.name} → ${write.spec.climbs.length} climbs (${write.markCount} new marks)`);
  }
  for (const playlist of plan.unpublish) {
    signal.throwIfAborted();
    await transact((transaction) =>
      transaction
        .update(playlists)
        .set({ isPublic: false, updatedAt: new Date() })
        .where(eq(playlists.id, playlist.id)),
    );
    log.info(`[recs]   ${playlist.key} → unpublished (no new marks left)`);
  }
  log.info(
    `[recs]   new-benchmarks playlists: ${written.length} written, ${plan.unchanged.length} unchanged, ${plan.belowMinimum.length} below the minimum, ${plan.unpublish.length} unpublished`,
  );
  return {
    written,
    unchanged: plan.unchanged.length,
    belowMinimum: plan.belowMinimum.length,
    unpublished: plan.unpublish.length,
  };
}

export async function runRefreshRecommendations(
  options: RefreshRecommendationsOptions,
): Promise<RefreshRecommendationsResult> {
  const { db, signal, log, posthog } = options;
  const transact = options.transact ?? defaultTransact(db);

  signal.throwIfAborted();
  await ensureJobSystemUser(transact, 'recommendations', options.systemUserAuthority);
  signal.throwIfAborted();

  log.info('[recs] recomputing setter stats…');
  await transact(async (transaction) => {
    await transaction.execute(buildRecomputeSetterStatsSql());
  });

  signal.throwIfAborted();
  const sendStats = await refreshSendStats(db, transact, signal, log, posthog);

  log.info('[recs] generating cohort playlists…');
  const playlistResults: RefreshRecommendationsResult['playlists'] = [];
  for (const cohort of COHORTS) {
    for (const slug of cohort.variants) {
      signal.throwIfAborted();
      const result = await upsertCohortPlaylist(db, transact, cohort, COHORT_VARIANTS[slug], log);
      playlistResults.push(result);
      log.info(
        `[recs]   ${result.name} → ${result.skipped ? 'SKIPPED (0 climbs, kept previous)' : `${result.count} climbs`}`,
      );
    }
  }

  log.info('[recs] weekly climb-stats history snapshot (catch-all boards)…');
  const history: RefreshRecommendationsResult['history'] = [];
  for (const board of HISTORY_CATCHUP_BOARDS) {
    signal.throwIfAborted();
    // The watermark read, the INSERT … SELECT and the watermark write commit
    // together, so a lost attempt never leaves a snapshot without its watermark.
    const { written, skipped } = await transact((transaction) =>
      snapshotClimbStatsHistoryIfDue(transaction, board, (message) => log.info(message)),
    );
    history.push({ board, written, skipped });
    log.info(`[recs]   history ${board} → ${skipped ? 'not due (skipped)' : `${written} rows`}`);
  }

  // After the history catch-up, so a seeded board's first run sees this
  // week's snapshot.
  log.info('[recs] diffing official benchmarks into the new-benchmarks ledger…');
  const benchmarkMarks = await refreshBenchmarkMarks({ db, transact, signal, log, now: options.now ?? new Date() });
  signal.throwIfAborted();
  log.info('[recs] generating new-benchmarks playlists…');
  const newBenchmarkPlaylists = await refreshNewBenchmarkPlaylists(db, transact, signal, log);
  log.info('[recs] done.');
  return { sendStats, playlists: playlistResults, history, benchmarkMarks, newBenchmarkPlaylists };
}
