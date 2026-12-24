import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { boardClimbRatings } from '../../schema/boards/unified';
import { CLIMB_OPINION_BASELINE, climbOpinionReadsEnabled, opinionBaseline } from '../climb-opinion-rollout';
import { repairImportedStats } from '../climb-stats/imported-opinion-repair';
import { refreshOpinionStats } from '../climb-stats/opinion-stats-update';
import type { ClimbStatsKey } from '../climb-stats/recompute';
import { USER_TICK_MUTATION_LOCK_SEED } from '../ticks/user-tick-mutation-lock';
import { conflictSetEntries } from '../util/conflict-guard';
import { rowsOf } from '../util/rows';
import { historyAlias, opinionWinners } from './history-winners';
import { climbOpinionConflict } from './index';
import { hasLegacyMoonRating } from './legacy';

const batchSize = 200;
const maxBatches = 16;

// Walk the receipt index in bounded pages. The cursor is private and wraps:
// newly committed earlier UUIDs and accounts busy during this run are eligible
// again on the next circuit. The source is never marked as consumed.
const receiptCursor = '__local_moonboard_opinion_receipts__';
const pageSize = 2_000;
type ReceiptPage = { after: string; through: string; more: boolean };

async function receiptPage(tx: JobDatabase): Promise<ReceiptPage | undefined> {
  const [page] = rowsOf<ReceiptPage>(
    await tx.execute(sql`
    WITH cursor AS (
      SELECT COALESCE((SELECT metadata->>'after' FROM board_shared_syncs
        WHERE board_type='boardsesh' AND table_name=${receiptCursor}), '') AS previous
    ), receipt_window AS MATERIALIZED (
      SELECT DISTINCT m.tick_uuid FROM moonboard_logbook_entries m
      WHERE m.created_at > (SELECT last_synchronized_at::timestamptz FROM board_shared_syncs
        WHERE board_type=${CLIMB_OPINION_BASELINE.boardType} AND table_name=${CLIMB_OPINION_BASELINE.tableName}
          AND metadata @> '{"historyVerified":true}'::jsonb)
        AND m.tick_uuid > (SELECT previous FROM cursor)
      ORDER BY m.tick_uuid LIMIT ${pageSize}
    )
    SELECT previous AS "after",coalesce(max(tick_uuid),'') AS through,count(tick_uuid)=${pageSize} AS more
    FROM cursor LEFT JOIN receipt_window ON true GROUP BY previous`),
  );
  return page;
}

async function advancePage(tx: JobDatabase, page: ReceiptPage) {
  if (!page.more && !page.after) {
    return;
  }
  const cursor = JSON.stringify({ after: page.more ? page.through : '' });
  await tx.execute(sql`INSERT INTO board_shared_syncs(board_type,table_name,metadata)
    VALUES('boardsesh',${receiptCursor},${cursor}::jsonb)
    ON CONFLICT(board_type,table_name) DO UPDATE SET metadata=excluded.metadata`);
}

// The restricted companion predates field clocks. Its receipt identifies
// a connected tick, unlike a CSV grade or a claimed native tick. Use the
// recorded source day, never ingestion time. Recheck after the user lock.
function missingOpinions(page: ReceiptPage, userId?: string) {
  const { setWhere } = climbOpinionConflict({ providerCorrection: 'new-supplier-only' });
  return sql`
    WITH baseline AS (
      SELECT last_synchronized_at::timestamptz AS cutoff FROM board_shared_syncs
      WHERE board_type = ${CLIMB_OPINION_BASELINE.boardType} AND table_name = ${CLIMB_OPINION_BASELINE.tableName}
        AND metadata @> '{"historyVerified":true}'::jsonb
    ), connected AS MATERIALIZED (
      SELECT t.user_id, t.board_type, a.canonical_uuid AS climb_uuid, t.angle,
        t.quality AS rating, t.difficulty, t.status::text, t.board_id, t.uuid, t.origin::text,
        date_trunc('day',t.climbed_at) AT TIME ZONE 'UTC' AS decided_at,
        NULL::text AS provider_id, NULL::text AS legacy_uuid
      FROM moonboard_logbook_entries m
      JOIN boardsesh_ticks t ON t.uuid = m.tick_uuid AND t.user_id = m.user_id
      CROSS JOIN baseline
      ${historyAlias(sql`t.board_type`, sql`t.climb_uuid`)}
      WHERE m.created_at > baseline.cutoff AND t.created_at > (baseline.cutoff AT TIME ZONE 'UTC')
        AND m.tick_uuid > ${page.after} AND m.tick_uuid <= ${page.through}
        ${userId === undefined ? sql`` : sql`AND m.user_id = ${userId}`}
        AND t.uuid = uuid_generate_v5(uuid_ns_url(), array_to_json(
          ARRAY['moonboard-logbook',m.user_id,m.account_id,m.entry_id]
        )::text)::text
        AND t.board_type = 'moonboard' AND t.origin = 'moonboard_import'
        AND NOT t.opinion_managed AND t.kilter_detached_at IS NULL
        AND (t.edited_at IS NULL OR t.edited_at = t.created_at)
        -- The source has only a local calendar day. UTC+14 can already
        -- be on tomorrow's date. Still wait for the UTC decision time.
        AND date_trunc('day',t.climbed_at) <= (m.created_at AT TIME ZONE 'UTC') + interval '14 hours'
        AND date_trunc('day',t.climbed_at) <= (now() AT TIME ZONE 'UTC')
        ${userId === undefined ? sql`` : sql`FOR KEY SHARE OF t`}
    ), legacy AS MATERIALIZED (
      SELECT user_id,board_climb_ratings.board_type,climb_uuid AS source_uuid,a.canonical_uuid AS climb_uuid,angle,rating,
        date_trunc('day',created_at) AT TIME ZONE 'UTC' AS decided_at
      FROM board_climb_ratings CROSS JOIN baseline
      ${historyAlias(sql`board_climb_ratings.board_type`, sql`board_climb_ratings.climb_uuid`)}
      WHERE ${hasLegacyMoonRating} AND rating_origin IS NULL
        AND updated_at > baseline.cutoff AT TIME ZONE 'UTC'
        AND user_id IN (SELECT user_id FROM connected)
    ), verified AS (
      SELECT * FROM connected
      UNION ALL
      -- The old writer stored a day, not a receipt ID. Keep its origin
      -- without assigning the stars to an unproven attempt.
      SELECT l.user_id,l.board_type,l.climb_uuid,l.angle,l.rating,NULL,NULL,NULL,NULL,
        'moonboard_import',l.decided_at,NULL,l.source_uuid
      FROM legacy l WHERE EXISTS (
        SELECT 1 FROM connected c WHERE c.user_id=l.user_id AND c.climb_uuid=l.climb_uuid
          AND c.angle=l.angle AND c.status='attempt' AND c.decided_at=l.decided_at
      )
    ), ${opinionWinners()},
    missing AS (
      SELECT excluded.* FROM candidates AS excluded
      LEFT JOIN board_climb_ratings USING (board_type,climb_uuid,angle,user_id)
      WHERE board_climb_ratings.id IS NULL OR ${setWhere}
    )`;
}

async function limits(tx: JobDatabase) {
  await tx.execute(sql`SET LOCAL statement_timeout = '4s'`);
  await tx.execute(sql`SET LOCAL lock_timeout = '300ms'`);
  await tx.execute(sql`SET LOCAL jit = off`);
}

async function repairBatch(db: JobDatabase, userId: string, page: ReceiptPage) {
  const { set, setWhere } = climbOpinionConflict({ providerCorrection: 'new-supplier-only' });
  const assignments = conflictSetEntries(boardClimbRatings, set).map(
    ({ column, value }) => sql`${sql.identifier(column.name)} = ${value}`,
  );
  return db.transaction(
    async (tx) => {
      await limits(tx);
      // Skip busy accounts. Read their committed receipts again on the next run.
      const [lock] = rowsOf<{ acquired: boolean }>(
        await tx.execute(sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${userId}, ${USER_TICK_MUTATION_LOCK_SEED}::bigint)) AS acquired`),
      );
      if (!lock?.acquired) {
        return { count: 0, repaired: 0 };
      }
      const changed = rowsOf<ClimbStatsKey>(
        await tx.execute(sql`
      ${missingOpinions(page, userId)}
      INSERT INTO board_climb_ratings (
        user_id,board_type,climb_uuid,angle,rating,rating_origin,rating_updated_at,
        difficulty,difficulty_origin,difficulty_updated_at,difficulty_status,difficulty_board_id,
        rating_tick_uuid,difficulty_tick_uuid,updated_at
      )
      SELECT user_id,board_type,climb_uuid,angle,rating,rating_origin,rating_updated_at,
        difficulty,difficulty_origin,difficulty_updated_at,difficulty_status,difficulty_board_id,
        rating_tick_uuid,difficulty_tick_uuid,clock_timestamp() AT TIME ZONE 'UTC'
      FROM missing ORDER BY climb_uuid,angle LIMIT ${batchSize}
      ON CONFLICT (board_type,climb_uuid,angle,user_id) DO UPDATE
        SET ${sql.join(assignments, sql`, `)} WHERE ${setWhere}
      RETURNING board_type AS "boardType",climb_uuid AS "climbUuid",angle`),
      );
      const repaired = changed.length ? await refreshOpinionStats(tx, changed, 'imported') : 0;
      return { count: changed.length, repaired };
    },
    { isolationLevel: 'repeatable read' },
  );
}

export async function repairMoonBoardOpinions(db: JobDatabase) {
  const totals = { changedOpinions: 0, repairedStats: 0 };
  if (!climbOpinionReadsEnabled()) {
    return totals;
  }
  const deadline = Date.now() + 60_000;
  const discovery = await db.transaction(async (tx) => {
    await limits(tx);
    const baseline = await opinionBaseline(tx);
    if (!baseline?.cutoff || baseline.metadata?.historyVerified !== true || baseline.metadata?.liveProgress) {
      return;
    }
    const page = await receiptPage(tx);
    if (!page) {
      return;
    }
    const accounts = page.through
      ? rowsOf<{ user_id: string }>(
          await tx.execute(sql`
      ${missingOpinions(page)} SELECT DISTINCT user_id FROM missing ORDER BY user_id LIMIT ${maxBatches}`),
        )
      : [];
    return { page, accounts };
  });
  if (!discovery) {
    return totals;
  }
  const { page, accounts } = discovery;
  let remaining = maxBatches;
  for (const { user_id: userId } of accounts) {
    while (remaining-- > 0 && Date.now() < deadline) {
      const result = await repairBatch(db, userId, page);
      totals.changedOpinions += result.count;
      totals.repairedStats += result.repaired;
      if (result.count < batchSize) {
        break;
      }
    }
  }
  if (remaining >= 0 && Date.now() < deadline) {
    await db.transaction(async (tx) => {
      await limits(tx);
      await advancePage(tx, page);
    });
  }
  if (Date.now() < deadline) {
    totals.repairedStats += await repairImportedStats(db);
  }
  return totals;
}
