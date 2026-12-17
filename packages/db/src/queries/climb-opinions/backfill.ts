import { gt, sql, type SQL } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { users } from '../../schema/auth/users';
import { boardClimbRatings } from '../../schema/boards/unified';
import { CLIMB_OPINION_BASELINE, climbOpinionWritesEnabled, protectGradeBaseline } from '../climb-opinion-rollout';
import { acquireUserTickMutationLock } from '../ticks/user-tick-mutation-lock';
import { conflictSetEntries } from '../util/conflict-guard';
import { rowsOf } from '../util/rows';
import { climbOpinionConflict } from './index';
import { validDifficulties, hasLegacySourceTime } from './legacy';

export type BackfillCounts = {
  accounts: number;
  keys: number;
  historicalStars: number;
  historicalGrades: number;
  projectedStars: number;
  projectedGrades: number;
  changes: number;
};

export type BackfillOptions = {
  apply: boolean;
  batchSize?: number;
  afterUserId?: string;
  /** Called only after the batch commits. The cursor is private, never print it. */
  checkpoint?: (lastUserId: string, counts: BackfillCounts) => void;
};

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
      SELECT COALESCE((
        SELECT last_synchronized_at::timestamptz AT TIME ZONE 'UTC' FROM board_shared_syncs
        WHERE board_type = ${CLIMB_OPINION_BASELINE.boardType}
          AND table_name = ${CLIMB_OPINION_BASELINE.tableName}
      ), now() AT TIME ZONE 'UTC') AS date
    ),
    eligible_ticks AS (
      SELECT t.*, CASE WHEN t.origin = 'moonboard_import' AND t.board_type = 'moonboard'
          AND t.uuid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND EXISTS (SELECT 1 FROM moonboard_logbook_entries m WHERE m.tick_uuid = t.uuid AND m.user_id = t.user_id)
        THEN 'native' ELSE t.origin::text END AS opinion_origin
      FROM boardsesh_ticks AS t
      WHERE t.user_id IN (${userIds}) AND t.kilter_detached_at IS NULL
        AND (t.quality IS NOT NULL OR t.difficulty IS NOT NULL)
        AND t.created_at <= (SELECT date FROM cutoff)
        AND t.updated_at <= (SELECT date FROM cutoff)
    ),
    history AS (
      SELECT t.user_id, t.board_type, COALESCE(a.canonical_uuid, t.climb_uuid) AS climb_uuid, t.angle,
        t.quality AS rating,
        CASE WHEN t.opinion_origin = 'moonboard_import' AND NOT EXISTS (
               SELECT 1 FROM moonboard_logbook_entries m WHERE m.tick_uuid = t.uuid AND m.user_id = t.user_id
                 AND t.uuid = uuid_generate_v5(uuid_ns_url(), array_to_json(
                   ARRAY['moonboard-logbook', m.user_id, m.account_id, m.entry_id]
                 )::text)::text
             ) THEN NULL
             WHEN t.status IN ('flash', 'send') AND t.kilter_id IS NOT NULL AND t.difficulty = r.difficulty_grade_id
                  AND (t.origin = 'kilter_pull' OR (t.kilter_synced_at IS NOT NULL AND t.updated_at <= t.kilter_synced_at))
             THEN NULL ELSE t.difficulty END AS difficulty,
        t.status::text AS status, t.board_id, t.opinion_origin AS origin,
        (CASE WHEN t.opinion_origin = 'moonboard_import' THEN date_trunc('day', t.climbed_at)
              ELSE t.climbed_at END) AT TIME ZONE 'UTC' AS decided_at, t.uuid, NULL::text AS provider_id
      FROM eligible_ticks AS t
      LEFT JOIN board_climb_aliases AS a ON a.board_type = t.board_type AND a.alias_uuid = t.climb_uuid
      LEFT JOIN board_climb_ratings AS r
        ON r.user_id = t.user_id AND r.board_type = t.board_type
        AND r.climb_uuid = COALESCE(a.canonical_uuid, t.climb_uuid) AND r.angle = t.angle
      UNION ALL
      SELECT user_id, board_climb_ratings.board_type, COALESCE(a.canonical_uuid, climb_uuid), angle,
        CASE WHEN rating_updated_at IS NULL THEN rating END,
        CASE WHEN difficulty_updated_at IS NULL THEN difficulty_grade_id END,
        NULL, NULL, 'kilter_pull', created_at AT TIME ZONE 'UTC', kilter_id, kilter_id
      FROM board_climb_ratings
      LEFT JOIN board_climb_aliases AS a ON a.board_type = board_climb_ratings.board_type AND a.alias_uuid = climb_uuid
      WHERE user_id IN (${userIds}) AND ${hasLegacySourceTime}
        AND created_at <= (SELECT date FROM cutoff)
    ),
    verified AS (
      SELECT * FROM history WHERE decided_at <= (SELECT date FROM cutoff) AT TIME ZONE 'UTC'
    ),
    stars AS (
      SELECT DISTINCT ON (user_id, board_type, climb_uuid, angle)
        user_id, board_type, climb_uuid, angle, rating, origin AS rating_origin, decided_at AS rating_updated_at,
        provider_id AS rating_kilter_id
      FROM verified WHERE rating BETWEEN 1 AND 5
      ORDER BY user_id, board_type, climb_uuid, angle, decided_at DESC, (origin = 'native') DESC, uuid DESC
    ),
    grades AS (
      SELECT DISTINCT ON (user_id, board_type, climb_uuid, angle)
        user_id, board_type, climb_uuid, angle, difficulty, origin AS difficulty_origin,
        decided_at AS difficulty_updated_at, status AS difficulty_status, board_id AS difficulty_board_id,
        provider_id AS difficulty_kilter_id
      FROM verified WHERE difficulty IN (${validDifficulties})
      ORDER BY user_id, board_type, climb_uuid, angle, decided_at DESC, (origin = 'native') DESC, uuid DESC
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
  const changed = apply
    ? sql`INSERT INTO board_climb_ratings (
          user_id, board_type, climb_uuid, angle, rating, rating_origin, rating_updated_at,
          difficulty, difficulty_origin, difficulty_updated_at, difficulty_status, difficulty_board_id,
          rating_kilter_id, difficulty_kilter_id
        )
        SELECT user_id, board_type, climb_uuid, angle, rating, rating_origin, rating_updated_at,
          difficulty, difficulty_origin, difficulty_updated_at, difficulty_status, difficulty_board_id,
          rating_kilter_id, difficulty_kilter_id
        FROM candidates WHERE true
        ON CONFLICT (board_type, climb_uuid, angle, user_id) DO UPDATE
        SET ${sql.join(assignments, sql`, `)} WHERE ${setWhere} RETURNING 1`
    : sql`SELECT 1 FROM projection WHERE would_change`;

  return sql`
    WITH ${candidates(userIds)},
    projection AS (
      SELECT excluded.rating AS stars, excluded.difficulty AS grade, ${setWhere} AS would_change,
        CASE WHEN ${set.ratingUpdatedAt} IS NOT NULL THEN ${set.rating} END AS next_stars,
        CASE WHEN ${set.difficultyUpdatedAt} IS NOT NULL THEN ${set.difficulty} END AS next_grade
      FROM candidates AS excluded
      LEFT JOIN board_climb_ratings USING (user_id, board_type, climb_uuid, angle)
    ),
    changes AS (${changed})
    SELECT COUNT(*)::int AS keys, COUNT(stars)::int AS "historicalStars", COUNT(grade)::int AS "historicalGrades",
      COUNT(next_stars)::int AS "projectedStars", COUNT(next_grade)::int AS "projectedGrades",
      (SELECT COUNT(*)::int FROM changes) AS changes
    FROM projection`;
}

export async function backfillClimbOpinions(db: JobDatabase, options: BackfillOptions): Promise<BackfillCounts> {
  const { apply, batchSize = 25, checkpoint } = options;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new Error('Batch size must be an integer from 1 to 100.');
  }
  if (apply) {
    if (!climbOpinionWritesEnabled()) {
      throw new Error('Deploy and enable all opinion writers before applying.');
    }
    // Persist the publication fence once, before reading any users. A partial
    // run or a rollback of public reads must not unfreeze the old model.
    await protectGradeBaseline(db);
  }
  let after = options.afterUserId;
  const counts: BackfillCounts = {
    accounts: 0,
    keys: 0,
    historicalStars: 0,
    historicalGrades: 0,
    projectedStars: 0,
    projectedGrades: 0,
    changes: 0,
  };
  for (;;) {
    const page = await db
      .select({ id: users.id })
      .from(users)
      .where(after === undefined ? undefined : gt(users.id, after))
      .orderBy(users.id)
      .limit(batchSize);
    if (!page.length) {
      return counts;
    }
    const accounts = page.map(({ id }) => id);
    const batch = await db.transaction(async (tx) => {
      if (apply) {
        // Match the tick/import writers' lock order. Select history after
        // acquiring locks so a concurrent withdrawal or move is visible.
        for (const userId of accounts) {
          await acquireUserTickMutationLock(tx, userId);
        }
      }
      const result = await tx.execute(batchStatement(accounts, apply));
      return rowsOf<Omit<BackfillCounts, 'accounts'>>(result)[0];
    });
    counts.accounts += accounts.length;
    counts.keys += batch.keys;
    counts.historicalStars += batch.historicalStars;
    counts.historicalGrades += batch.historicalGrades;
    counts.projectedStars += batch.projectedStars;
    counts.projectedGrades += batch.projectedGrades;
    counts.changes += batch.changes;
    after = accounts[accounts.length - 1];
    if (apply) {
      checkpoint?.(after, { ...counts });
    }
  }
}
