import { setTimeout as pause } from 'node:timers/promises';
import { gt, sql, type SQL } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { users } from '../../schema/auth/users';
import { boardseshTicks } from '../../schema/app/ascents';
import { boardClimbRatings } from '../../schema/boards/unified';
import { CLIMB_OPINION_BASELINE, RolloutError } from '../climb-opinion-rollout';
import { advanceHistory, checkHistoryStart } from './history-progress';
import type { LiveCheckpoint } from './live-checkpoint';
import type { LiveOpinionPace } from './live-pace';
import { retryOpinionBatch, BusyTickBatch } from './retry-batch';
import { USER_TICK_MUTATION_LOCK_SEED } from '../ticks/user-tick-mutation-lock';
import { conflictSetEntries } from '../util/conflict-guard';
import { rowsOf } from '../util/rows';
import { climbAliasTarget } from '../aliases';
import { climbOpinionConflict } from './index';
import { validDifficulties, hasLegacySourceTime, hasLegacyMoonRating } from './legacy';

export type BackfillCounts = {
  accounts: number;
  keys: number;
  historicalStars: number;
  historicalGrades: number;
  projectedStars: number;
  projectedGrades: number;
  changes: number;
  excludedUpdates: number;
  excludedCatalogueGrades: number;
  excludedKilterCopies: number;
  restoredMoonAttempts: number;
};

export type BackfillOptions = {
  apply: boolean;
  batchSize?: number;
  pauseMs?: number;
  livePace?: LiveOpinionPace;
  replay?: LiveCheckpoint<string>;
  afterUserId?: string;
  /** Called only after the batch commits. The cursor is private, never print it. */
  checkpoint?: (lastUserId: string, counts: BackfillCounts) => void;
};

// A missing alias keeps the original ID (possibly a missing receipt tick).
// A known alias that has no terminal climb cannot receive a historical vote.
function historyAlias(board: SQL, climb: SQL): SQL {
  const target = climbAliasTarget(sql`direct.board_type`, sql`direct.alias_uuid`, sql`direct.canonical_uuid`);
  return sql`
    -- Each key is unique. LIMIT prevents a hash join scanning the entire
    -- alias catalogue for one logbook. Resolve any chain just once per row.
    LEFT JOIN LATERAL (
      SELECT board_type, alias_uuid, canonical_uuid FROM board_climb_aliases
      WHERE board_type = ${board} AND alias_uuid = ${climb} LIMIT 1
    ) direct ON true
    JOIN LATERAL (
      SELECT CASE WHEN direct.alias_uuid IS NULL THEN ${climb} ELSE ${target} END AS canonical_uuid LIMIT 1
    ) a ON direct.alias_uuid IS NULL OR a.canonical_uuid IS NOT NULL`;
}

// Rank each field independently. An attempt, send and flash are equally
// eligible. A native decision takes precedence over a provider on a tie.
// Kilter's separate rating can exist without a tick. Do not re-date the copy
// its importer wrote to a linked tick as if the user voted a second time.
// A connected logbook can claim an existing tick without changing its
// values or UUID. Native v4 ticks retain their exact time and personal grade.
// Both importers generate v5 IDs. Only the connected ID proves a personal
// grade, since the CSV importer stored the catalogue grade on the tick.
// The persistent cutoff excludes prefills from repeats after the first run.
function candidates(userIds: SQL): SQL {
  return sql`
    cutoff AS (
      SELECT COALESCE(last_synchronized_at::timestamptz, now()) AT TIME ZONE 'UTC' AS date,
        metadata->>'throughUser' AS through_user, metadata->>'historyLoaded' = 'true' AS loaded
      FROM (SELECT 1) AS singleton
      LEFT JOIN board_shared_syncs ON board_type = ${CLIMB_OPINION_BASELINE.boardType}
        AND table_name = ${CLIMB_OPINION_BASELINE.tableName}
    ),
    -- An inferred-session or note edit advances updated_at even though no vote
    -- changed. Only filter such rows once this account was actually processed.
    rated_ticks AS (
      SELECT t.user_id, t.uuid, t.board_type, t.climb_uuid, t.angle, t.quality, t.difficulty, t.status,
        t.board_id, t.origin, t.climbed_at, t.kilter_id, t.kilter_synced_at,
        (c.loaded OR t.user_id <= c.through_user) IS TRUE AS processed, t.updated_at > c.date AS touched_after_cutoff
      FROM boardsesh_ticks AS t CROSS JOIN cutoff c
      -- New native writes and moves already applied only explicitly edited
      -- fields. Their tick copies may contain stale prefills during handover.
      WHERE t.user_id IN (${userIds}) AND t.kilter_detached_at IS NULL AND NOT t.opinion_managed
        AND (t.quality IS NOT NULL OR t.difficulty IS NOT NULL) AND t.created_at <= c.date
    ),
    eligible_ticks AS (
      SELECT t.*, CASE WHEN t.origin = 'moonboard_import' AND t.board_type = 'moonboard'
          AND t.uuid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND EXISTS (SELECT 1 FROM moonboard_logbook_entries m WHERE m.tick_uuid = t.uuid AND m.user_id = t.user_id)
        THEN 'native' ELSE t.origin::text END AS opinion_origin
      FROM rated_ticks AS t WHERE NOT (processed AND touched_after_cutoff)
    ),
    -- Reuse this batch's stored votes for synced copies, standalone ratings
    -- and the final comparison. Avoid fetching the same row for each repeat.
    stored AS MATERIALIZED (
      SELECT id, user_id, board_type, climb_uuid, angle, created_at, updated_at,
        rating, rating_updated_at, rating_origin, rating_kilter_id, difficulty,
        difficulty_updated_at, difficulty_origin, difficulty_kilter_id, difficulty_grade_id,
        kilter_source_checked, kilter_id, kilter_detached_at, aurora_id
      FROM board_climb_ratings WHERE user_id IN (${userIds})
    ),
    -- Resolve a repeated climb once per board, even across angles and accounts.
    tick_aliases AS MATERIALIZED (
      SELECT k.board_type, k.climb_uuid, a.canonical_uuid
      FROM (SELECT DISTINCT board_type, climb_uuid FROM eligible_ticks) k
      ${historyAlias(sql`k.board_type`, sql`k.climb_uuid`)}
    ),
    -- A new logbook can look like a single row until ANALYZE. Full joins
    -- prevent a nested scan of every alias and stored opinion per tick.
    -- Discard unmatched votes and alias cycles after materialization.
    tick_sources AS MATERIALIZED (
      SELECT t.*, a.canonical_uuid, r.difficulty_grade_id AS copied_grade, r.kilter_source_checked
      FROM eligible_ticks t
      FULL JOIN tick_aliases a ON a.board_type = t.board_type AND a.climb_uuid = t.climb_uuid
      FULL JOIN stored r ON r.user_id = t.user_id AND r.board_type = t.board_type
        AND r.climb_uuid = a.canonical_uuid AND r.angle = t.angle
    ),
    tick_history AS (
      SELECT t.user_id, t.board_type, t.canonical_uuid AS climb_uuid, t.angle,
        t.quality AS rating, t.difficulty AS raw_grade,
        CASE WHEN t.opinion_origin = 'moonboard_import' AND NOT EXISTS (
               SELECT 1 FROM moonboard_logbook_entries m WHERE m.tick_uuid = t.uuid AND m.user_id = t.user_id
                 AND t.uuid = uuid_generate_v5(uuid_ns_url(), array_to_json(
                   ARRAY['moonboard-logbook', m.user_id, m.account_id, m.entry_id]
                 )::text)::text
             ) THEN NULL
             -- Session and note edits also advance updated_at. A later touch
             -- cannot prove a new decision matching the synced provider grade.
             -- After a committed batch a corrected supplier can replace the
             -- raw grade. Never reinterpret its old copy as a later decision.
             WHEN t.status IN ('flash', 'send') AND t.kilter_id IS NOT NULL
                  AND (t.origin = 'kilter_pull' OR t.kilter_synced_at IS NOT NULL)
                  AND (t.difficulty = t.copied_grade
                    OR (t.processed AND t.kilter_source_checked)
                    OR (t.climb_uuid <> t.canonical_uuid AND EXISTS (
                      SELECT 1 FROM board_climb_ratings original WHERE original.user_id = t.user_id
                        AND original.board_type = t.board_type AND original.climb_uuid = t.climb_uuid
                        AND original.angle = t.angle AND (original.difficulty_grade_id = t.difficulty
                          OR (t.processed AND original.kilter_source_checked))
                    )))
             THEN NULL ELSE t.difficulty END AS difficulty,
        t.status::text AS status, t.board_id, t.opinion_origin AS origin,
        (CASE WHEN t.opinion_origin = 'moonboard_import' THEN date_trunc('day', t.climbed_at)
              ELSE t.climbed_at END) AT TIME ZONE 'UTC' AS decided_at, t.uuid, NULL::text AS provider_id
      FROM tick_sources t WHERE t.canonical_uuid IS NOT NULL
    ),
    legacy_moon AS (
      SELECT id, user_id, board_climb_ratings.board_type, a.canonical_uuid AS climb_uuid,
        climb_uuid AS source_uuid, angle, rating, created_at
      FROM stored AS board_climb_ratings
      ${historyAlias(sql`board_climb_ratings.board_type`, sql`board_climb_ratings.climb_uuid`)}
      CROSS JOIN cutoff c
      -- Legacy created_at is the source day at neutral noon. Compare at midnight.
      WHERE ${hasLegacyMoonRating} AND rating_origin IS NULL
        AND date_trunc('day', created_at) <= c.date
        -- Retired IDs stay unclocked. Never replay them over later edits or
        -- pick a different attempt after one of two same-day attempts was deleted.
        AND (c.loaded OR user_id <= c.through_user) IS NOT TRUE
    ),
    -- A large new logbook can still look like one row to the planner.
    -- Bound each input to these accounts before merging by UUID. Keep
    -- unmatched receipts (deleted ticks) and unmatched ticks (no proof).
    moon_owners AS MATERIALIZED (
      SELECT DISTINCT user_id FROM legacy_moon
    ),
    moon_changes AS (
      SELECT user_id, tick_uuid, max(created_at) AS last_change
      FROM logbook_changes WHERE user_id IN (${userIds}) AND user_id IN (SELECT user_id FROM moon_owners)
      GROUP BY user_id, tick_uuid
    ),
    moon_receipts AS (
      SELECT user_id, tick_uuid, account_id, entry_id, created_at AT TIME ZONE 'UTC' AS received
      FROM moonboard_logbook_entries WHERE user_id IN (${userIds}) AND user_id IN (SELECT user_id FROM moon_owners)
        AND created_at <= (SELECT date FROM cutoff) AT TIME ZONE 'UTC'
    ),
    moon_ticks AS (
      SELECT id, uuid AS tick_uuid, user_id, climb_uuid, angle, status, origin, quality, opinion_managed, climbed_at::date AS day, created_at
      FROM boardsesh_ticks WHERE user_id IN (${userIds}) AND user_id IN (SELECT user_id FROM moon_owners)
        AND board_type = 'moonboard'
    ),
    moon_entries AS MATERIALIZED (
      SELECT user_id, tick_uuid, t.id, t.climb_uuid, t.angle, t.status, t.origin, t.quality, t.opinion_managed, t.day, t.created_at,
        m.account_id, m.entry_id, m.received IS NOT NULL AND l.last_change IS DISTINCT FROM m.received AS uncertain
      FROM moon_ticks t FULL JOIN moon_receipts m USING (user_id, tick_uuid)
      FULL JOIN moon_changes l USING (user_id, tick_uuid)
    ),
    -- A receipt and the original logbook changes share the transaction
    -- start time. An edited entry or one with expired change history could
    -- have been the rated attempt. A deleted tick has lost even its climb.
    moon_evidence AS (
      SELECT e.*, a.canonical_uuid AS canonical,
        bool_or(e.id IS NULL) OVER (PARTITION BY e.user_id) AS missing_tick,
        count(*) FILTER (WHERE uncertain) OVER (
          PARTITION BY e.user_id, a.canonical_uuid
        ) AS uncertain_entries
      FROM moon_entries e
      ${historyAlias(sql`'moonboard'`, sql`e.climb_uuid`)}
      WHERE e.id IS NOT NULL OR e.entry_id IS NOT NULL
    ),
    -- A legacy rating records a day, not an entry ID. Count all candidate
    -- attempts before filtering out claims and existing stars. Require a
    -- unique match in both directions, including across retired climb IDs.
    -- A full join keeps both inputs in a single pass even if the planner
    -- estimates just one rating. Discard unmatched attempts in moon_matches.
    moon_pairs AS MATERIALIZED (
      SELECT r.*, t.id AS tick_id, t.quality, t.opinion_managed, t.tick_uuid AS uuid, t.account_id, t.entry_id,
        -- Only the candidate itself can lack a clean change record.
        t.uncertain_entries = t.uncertain::int AS no_uncertain_sibling
      FROM legacy_moon r FULL JOIN (
        SELECT * FROM moon_evidence WHERE status = 'attempt' AND origin = 'moonboard_import'
          AND NOT missing_tick AND created_at <= (SELECT date FROM cutoff)
      ) t ON t.user_id = r.user_id AND t.canonical = r.climb_uuid
        AND t.angle = r.angle AND t.day = r.created_at::date
    ),
    moon_matches AS (
      SELECT *, count(tick_id) OVER (PARTITION BY id) AS attempts,
        count(*) OVER (PARTITION BY tick_id) AS ratings
      FROM moon_pairs WHERE id IS NOT NULL
    ),
    -- Retain the vote even without an attributable tick. All rows for an
    -- ambiguous rating produce the same null match. Reuse this projection
    -- for both writes instead of joining every restored tick back to history.
    moon_history AS MATERIALIZED (
      SELECT DISTINCT ON (id) user_id, board_type, climb_uuid, angle, rating, created_at, source_uuid,
        tick_id, CASE WHEN attempts = 1 AND ratings = 1 AND quality IS NULL AND entry_id IS NOT NULL
          AND uuid = uuid_generate_v5(uuid_ns_url(), array_to_json(
            ARRAY['moonboard-logbook', user_id, account_id, entry_id]
          )::text)::text
          AND NOT opinion_managed AND no_uncertain_sibling THEN uuid END AS matched_uuid
      -- Skip scanning receipts and logbook changes when no account needs restoration.
      FROM moon_matches WHERE EXISTS (SELECT 1 FROM moon_owners)
    ),
    missing_attempt_stars AS (
      SELECT tick_id, rating FROM moon_history WHERE matched_uuid IS NOT NULL
    ),
    history AS (
      SELECT user_id, board_type, climb_uuid, angle, rating, difficulty, status, board_id, origin, decided_at, uuid, provider_id, NULL::text AS legacy_uuid
      FROM tick_history
      UNION ALL
      SELECT user_id, board_type, climb_uuid, angle, rating, NULL, NULL, NULL, 'moonboard_import',
        date_trunc('day', created_at) AT TIME ZONE 'UTC', matched_uuid, NULL, source_uuid
      FROM moon_history
      UNION ALL
      SELECT user_id, board_climb_ratings.board_type, COALESCE(a.canonical_uuid, climb_uuid), angle,
        CASE WHEN rating_updated_at IS NULL THEN rating END,
        CASE WHEN difficulty_updated_at IS NULL THEN difficulty_grade_id END,
        NULL, NULL, 'kilter_pull', created_at AT TIME ZONE 'UTC', kilter_id, kilter_id, NULL
      FROM stored AS board_climb_ratings
      LEFT JOIN LATERAL (
        SELECT canonical_uuid FROM board_climb_aliases
        WHERE board_type = board_climb_ratings.board_type AND alias_uuid = board_climb_ratings.climb_uuid LIMIT 1
      ) a ON true
      WHERE ${hasLegacySourceTime}
        AND ((rating_updated_at IS NULL AND rating IS NOT NULL)
          OR (difficulty_updated_at IS NULL AND difficulty_grade_id IS NOT NULL))
        AND created_at <= (SELECT date FROM cutoff)
    ),
    verified AS (
      SELECT * FROM history WHERE decided_at <= (SELECT date FROM cutoff) AT TIME ZONE 'UTC'
    ),
    stars AS (
      SELECT DISTINCT ON (user_id, board_type, climb_uuid, angle)
        user_id, board_type, climb_uuid, angle, rating, origin AS rating_origin, decided_at AS rating_updated_at,
        provider_id AS rating_kilter_id,
        CASE WHEN origin IN ('aurora_pull','json_import','moonboard_import') THEN uuid END AS rating_tick_uuid
      FROM verified WHERE rating BETWEEN 1 AND 5
      ORDER BY user_id, board_type, climb_uuid, angle, decided_at DESC, (origin = 'native') DESC,
        provider_id ASC NULLS LAST, uuid DESC NULLS LAST, legacy_uuid DESC NULLS LAST
    ),
    grades AS (
      SELECT DISTINCT ON (user_id, board_type, climb_uuid, angle)
        user_id, board_type, climb_uuid, angle, difficulty, origin AS difficulty_origin,
        decided_at AS difficulty_updated_at, status AS difficulty_status, board_id AS difficulty_board_id,
        provider_id AS difficulty_kilter_id,
        CASE WHEN origin IN ('aurora_pull','json_import','moonboard_import') THEN uuid END AS difficulty_tick_uuid
      FROM verified WHERE difficulty IN (${validDifficulties})
      ORDER BY user_id, board_type, climb_uuid, angle, decided_at DESC, (origin = 'native') DESC,
        provider_id ASC NULLS LAST, uuid DESC NULLS LAST
    ),
    candidates AS (
      SELECT * FROM stars FULL JOIN grades USING (user_id, board_type, climb_uuid, angle)
    )`;
}

// The same conditional assignments run in a projection for the dry run and
// under the row lock during apply. A full outer join and data-modifying CTE
// keep this set-based without sending account-level tick history to the CLI.
function batchStatement(accounts: string[], apply: boolean): SQL {
  const userIds = sql.join(
    accounts.map((id) => sql`${id}`),
    sql`, `,
  );
  const { set, setWhere } = climbOpinionConflict();
  const assignments = conflictSetEntries(boardClimbRatings, set).map(
    ({ column, value }) => sql`${sql.identifier(column.name)} = ${value}`,
  );
  // Both writes read the same pre-merge snapshot. A newer current opinion
  // can therefore win without erasing the stars attached to the old attempt.
  const restored = apply
    ? sql`UPDATE boardsesh_ticks t SET quality = m.rating, updated_at = clock_timestamp() AT TIME ZONE 'UTC'
        FROM missing_attempt_stars m WHERE t.id = m.tick_id AND t.quality IS NULL
          AND t.user_id IN (${userIds}) AND t.board_type = 'moonboard' RETURNING 1`
    : sql`SELECT 1 FROM missing_attempt_stars`;
  // Locking the accounts precedes this snapshot. Skip unchanged rows before
  // INSERT to avoid locking every opinion and advancing its sequence on replay.
  // Recheck winners under the row lock if an insert actually conflicts.
  const changed = apply
    ? sql`INSERT INTO board_climb_ratings (
          user_id, board_type, climb_uuid, angle, rating, rating_origin, rating_updated_at,
          difficulty, difficulty_origin, difficulty_updated_at, difficulty_status, difficulty_board_id,
          rating_kilter_id, difficulty_kilter_id, rating_tick_uuid, difficulty_tick_uuid
        )
        SELECT user_id, board_type, climb_uuid, angle, rating, rating_origin, rating_updated_at,
          difficulty, difficulty_origin, difficulty_updated_at, difficulty_status, difficulty_board_id,
          rating_kilter_id, difficulty_kilter_id, rating_tick_uuid, difficulty_tick_uuid
        FROM projection WHERE would_change
        ON CONFLICT (board_type, climb_uuid, angle, user_id) DO UPDATE
        SET ${sql.join(assignments, sql`, `)} WHERE ${setWhere} RETURNING 1`
    : sql`SELECT 1 FROM projection WHERE would_change`;

  return sql`
    WITH ${candidates(userIds)},
    -- As above, pair once even with stale statistics. Stored votes without
    -- a candidate must never contribute to the projection or be withdrawn.
    paired AS MATERIALIZED (
      SELECT excluded.*, (board_climb_ratings.id IS NULL OR ${setWhere}) AS would_change,
        CASE WHEN ${set.ratingUpdatedAt} IS NOT NULL THEN ${set.rating} END AS next_stars,
        CASE WHEN ${set.difficultyUpdatedAt} IS NOT NULL THEN ${set.difficulty} END AS next_grade
      FROM candidates AS excluded
      FULL JOIN stored AS board_climb_ratings USING (user_id, board_type, climb_uuid, angle)
    ),
    projection AS (SELECT * FROM paired WHERE user_id IS NOT NULL),
    restored AS (${restored}),
    changes AS (${changed})
    SELECT COUNT(*)::int AS keys, COUNT(rating)::int AS "historicalStars", COUNT(difficulty)::int AS "historicalGrades",
      COUNT(next_stars)::int AS "projectedStars", COUNT(next_grade)::int AS "projectedGrades",
      (SELECT COUNT(*)::int FROM rated_ticks WHERE processed AND touched_after_cutoff) AS "excludedUpdates",
      (SELECT COUNT(*)::int FROM tick_history WHERE raw_grade IS NOT NULL AND difficulty IS NULL
        AND origin = 'moonboard_import') AS "excludedCatalogueGrades",
      (SELECT COUNT(*)::int FROM tick_history WHERE raw_grade IS NOT NULL AND difficulty IS NULL
        AND origin <> 'moonboard_import') AS "excludedKilterCopies",
      (SELECT COUNT(*)::int FROM restored) AS "restoredMoonAttempts",
      (SELECT COUNT(*)::int FROM changes) AS changes
    FROM projection`;
}

// The live connection also enforces these limits during setup.
const limits = sql`set_config('statement_timeout', '5s', true), set_config('lock_timeout', '1s', true)`;
// Disable JIT before planning the recursive alias lookups.
const batchSettings = sql`${limits}, set_config('jit', 'off', true)`;

async function prepareBatch(tx: JobDatabase, accounts: string[]) {
  const ids = sql.join(
    accounts.map((id) => sql`${id}`),
    sql`, `,
  );
  // Keep history in a separate statement so its snapshot includes a writer
  // that committed just before we acquired the account lock.
  const locks = await tx.execute(sql`
    SELECT ${batchSettings},
      bool_and(pg_try_advisory_xact_lock(hashtextextended(user_id, ${USER_TICK_MUTATION_LOCK_SEED}::bigint))) AS locked
    FROM (SELECT unnest(ARRAY[${ids}]::text[]) AS user_id ORDER BY user_id) ordered`);
  if (rowsOf<{ locked: boolean }>(locks)[0]?.locked !== true) {
    throw new BusyTickBatch('A tick is being saved. Retry this batch.');
  }
}

// Count only enough indexed rows to split a page. Never hold tick locks
// during planning. One oversized account is a batch of its own.
async function planPage(db: JobDatabase, after: string | undefined, batchSize: number) {
  const budget = 200;
  const page = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT ${limits}`);
    return tx
      .select({
        id: users.id,
        ticks: sql<number>`(SELECT count(*)::int FROM (
      SELECT 1 FROM ${boardseshTicks} WHERE boardsesh_ticks.user_id = users.id LIMIT ${budget + 1}
    ) bounded)`,
      })
      .from(users)
      .where(after === undefined ? undefined : gt(users.id, after))
      .orderBy(users.id)
      .limit(batchSize);
  });
  const batches: string[][] = [];
  let running = 0;
  for (const { id, ticks } of page) {
    if (!batches.length || running + ticks > budget) {
      batches.push([]);
      running = 0;
    }
    batches[batches.length - 1].push(id);
    running += ticks;
  }
  return batches;
}

export async function backfillClimbOpinions(db: JobDatabase, options: BackfillOptions): Promise<BackfillCounts> {
  const { apply, batchSize = 25, checkpoint, pauseMs = 0 } = options;
  if (!Number.isSafeInteger(pauseMs) || pauseMs < 0 || pauseMs > 60000) {
    throw new RolloutError('Choose a --pause-ms between 0 and 60000.');
  }
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new Error('Batch size must be an integer from 1 to 100.');
  }
  if (apply) {
    await checkHistoryStart(db, !!options.replay, options.afterUserId);
  }
  const replay = apply ? options.replay : undefined;
  let after = replay ? replay.after : options.afterUserId;
  const counts: BackfillCounts = {
    accounts: 0,
    keys: 0,
    historicalStars: 0,
    historicalGrades: 0,
    projectedStars: 0,
    projectedGrades: 0,
    changes: 0,
    excludedUpdates: 0,
    excludedCatalogueGrades: 0,
    excludedKilterCopies: 0,
    restoredMoonAttempts: 0,
  };
  for (;;) {
    const batches = await planPage(db, after, batchSize);
    options.livePace?.check();
    if (!batches.length) {
      if (replay) {
        await replay.finish(db, after);
      } else if (apply) {
        await db.transaction(async (tx) => {
          await tx.execute(sql`SELECT ${limits}`);
          await advanceHistory(tx);
        });
      }
      return counts;
    }
    for (const accounts of batches) {
      if (counts.accounts && pauseMs) {
        await pause(pauseMs);
      }
      const last = accounts[accounts.length - 1];
      const batch = await retryOpinionBatch(options.livePace, () =>
        db.transaction(async (tx) => {
          if (apply) {
            await prepareBatch(tx, accounts);
          } else {
            await tx.execute(sql`SELECT ${batchSettings}`);
          }
          const result = await tx.execute(batchStatement(accounts, apply));
          const counts = rowsOf<Omit<BackfillCounts, 'accounts'>>(result)[0];
          if (replay) {
            // A committed repair invalidates the entire clean prefix, even if
            // the runner loses its connection while receiving COMMIT.
            await replay.save(tx, after, counts.changes || counts.restoredMoonAttempts ? undefined : last);
          } else if (apply) {
            await advanceHistory(tx, last);
          }
          return counts;
        }),
      );
      if (replay && (batch.changes || batch.restoredMoonAttempts)) {
        throw new RolloutError('Replay made additional repairs. Check sync and repeat backfill before enabling reads.');
      }
      counts.accounts += accounts.length;
      counts.keys += batch.keys;
      counts.historicalStars += batch.historicalStars;
      counts.historicalGrades += batch.historicalGrades;
      counts.projectedStars += batch.projectedStars;
      counts.projectedGrades += batch.projectedGrades;
      counts.changes += batch.changes;
      counts.excludedUpdates += batch.excludedUpdates;
      counts.excludedCatalogueGrades += batch.excludedCatalogueGrades;
      counts.excludedKilterCopies += batch.excludedKilterCopies;
      counts.restoredMoonAttempts += batch.restoredMoonAttempts;
      after = last;
      if (apply) {
        checkpoint?.(after, { ...counts });
        await options.livePace?.afterCommit();
      }
    }
  }
}
