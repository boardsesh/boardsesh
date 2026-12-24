import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardseshTicks, type BoardseshTick } from '../../schema/app/ascents';
import {
  boardClimbAliases,
  boardClimbRatings as opinions,
  type NewBoardClimbRating,
} from '../../schema/boards/unified';
import { difficultyIds, validDifficulties, hasLegacySourceTime, hasLegacyMoonRating } from './legacy';

type OpinionTransaction = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'insert' | 'select'>;

export type ClimbOpinionKey = Pick<BoardseshTick, 'userId' | 'boardType' | 'climbUuid' | 'angle'>;
export type ClimbOpinionEdit = ClimbOpinionKey & {
  /** Omit an untouched field, even when the tick has a prefilled value. Null withdraws. */
  rating?: number | null;
  difficulty?: number | null;
  origin?: BoardseshTick['origin'];
  /** The accepted tick supplying a provider vote, even when a later snapshot omits it. */
  sourceTickUuid?: string;
  /** Time of the decision, never the time a sync payload happened to arrive. */
  decidedAt?: Date;
  /** Preserve a previous native star decision across a later first-send grade correction. */
  ratingDecidedAt?: Date;
  status?: BoardseshTick['status'] | null;
  boardId?: number | null;
};

/** Used by both the per-tick writer and providers attaching their own metadata. */
export function buildClimbOpinionValues(edit: ClimbOpinionEdit): NewBoardClimbRating {
  const { userId, boardType, climbUuid, angle, origin = 'native', rating, difficulty } = edit;
  const row: NewBoardClimbRating = { userId, boardType, climbUuid, angle };
  const decidedAt = edit.decidedAt ?? (origin === 'native' ? new Date() : undefined);
  // Keep unreliable imports in history without blocking later votes or clears.
  if (
    !decidedAt ||
    !Number.isFinite(decidedAt.getTime()) ||
    (origin !== 'native' && decidedAt.getTime() > Date.now())
  ) {
    return row;
  }
  if (rating === null || (rating !== undefined && Number.isInteger(rating) && rating >= 1 && rating <= 5)) {
    row.rating = rating;
    row.ratingUpdatedAt =
      origin === 'native' && edit.ratingDecidedAt && edit.ratingDecidedAt < decidedAt
        ? edit.ratingDecidedAt
        : decidedAt;
    row.ratingOrigin = origin;
    if (edit.sourceTickUuid) {
      row.ratingTickUuid = edit.sourceTickUuid;
    }
  }
  if (difficulty === null || (difficulty !== undefined && difficultyIds.has(difficulty))) {
    row.difficulty = difficulty;
    row.difficultyUpdatedAt = decidedAt;
    row.difficultyOrigin = origin;
    if (edit.sourceTickUuid) {
      row.difficultyTickUuid = edit.sourceTickUuid;
    }
    row.difficultyStatus = difficulty === null ? null : (edit.status ?? null);
    row.difficultyBoardId = difficulty === null ? null : (edit.boardId ?? null);
  }
  return row;
}

function excluded(column: PgColumn): SQL {
  return sql`EXCLUDED.${sql.identifier(column.name)}`;
}

// Apply the same field-specific fallback to incoming votes and final withdrawals.
// Only a legacy field with a value can borrow the provider's UTC created_at.
function decisionClock(clock: PgColumn, hasLegacyValue: SQL): SQL {
  return sql`COALESCE(${clock},
    CASE WHEN ${hasLegacySourceTime} AND ${hasLegacyValue} THEN ${opinions.createdAt} AT TIME ZONE 'UTC' END,
    '-infinity'::timestamptz)`;
}

const ratingClock = sql`CASE WHEN ${hasLegacyMoonRating} THEN
  date_trunc('day', ${opinions.createdAt}) AT TIME ZONE 'UTC'
  ELSE ${decisionClock(opinions.ratingUpdatedAt, sql`${opinions.rating} IS NOT NULL`)} END`;
const difficultyClock = decisionClock(
  opinions.difficultyUpdatedAt,
  sql`${opinions.difficultyGradeId} IN (${validDifficulties})`,
);

// Compare under the ON CONFLICT row lock. Allow the first metadata stamp
// at the same instant as created_at and prefer native decisions on ties.
function wins(
  clock: PgColumn,
  origin: PgColumn,
  existing: SQL,
  supplier: PgColumn,
  tickUuid: PgColumn,
  field: PgColumn,
  correction: boolean | 'new-supplier-only',
): SQL {
  const incoming = excluded(clock);
  // REMOVE clears only the affected value and origin. The same provider
  // decision may reattach at its original time. Neither an explicit clear
  // nor a different record at that time can be mistaken for a replay.
  // A provider correction can retain the creation time and UUID. Compare
  // the field itself so a redelivery is a no-op, including a repeated clear.
  // For two active records, use the same UUID ordering as the Kilter fold.
  const incomingSupplier = excluded(supplier);
  // The largest accepted UUID wins across pages, even if its entry has
  // disappeared from a later snapshot. A correction may change the same
  // source's value. A native withdrawal is never an eligible provider tie.
  const candidate = excluded(tickUuid);
  const corrected = correction
    ? sql`OR (
      ${origin} IN ('aurora_pull','json_import','moonboard_import')
      AND ${candidate} IS NOT NULL AND (
        ${tickUuid} IS NULL OR ${candidate} > ${tickUuid}
        ${correction === true ? sql`OR (${candidate} = ${tickUuid} AND ${excluded(field)} IS DISTINCT FROM ${field})` : sql``}
      )
    )`
    : sql``;
  return sql`(${incoming} IS NOT NULL AND (
    ${incoming} > ${existing}
    OR (${incoming} = ${existing} AND (
      ${clock} IS NULL OR (${excluded(origin)} = 'native' AND ${origin} IS DISTINCT FROM 'native')
      ${corrected}
      OR (${excluded(origin)} = 'kilter_pull' AND (
        (${origin} IS NULL AND ${incomingSupplier} = ${supplier})
        OR (${origin} = 'kilter_pull' AND (
          ${incomingSupplier} < ${supplier}
          OR (${incomingSupplier} = ${supplier} AND ${excluded(field)} IS DISTINCT FROM ${field})
        ))
      ))
    ))
  ))`;
}

function merged(column: PgColumn, newer: SQL): SQL {
  return sql`CASE WHEN ${newer} THEN ${excluded(column)} ELSE ${column} END`;
}

/** Providers may add their own SET assignments and OR their metadata guard into setWhere. */
export function climbOpinionConflict({
  providerCorrection = false,
}: { providerCorrection?: boolean | 'new-supplier-only' } = {}) {
  const stars = wins(
    opinions.ratingUpdatedAt,
    opinions.ratingOrigin,
    ratingClock,
    opinions.ratingKilterId,
    opinions.ratingTickUuid,
    opinions.rating,
    providerCorrection,
  );
  const grade = wins(
    opinions.difficultyUpdatedAt,
    opinions.difficultyOrigin,
    difficultyClock,
    opinions.difficultyKilterId,
    opinions.difficultyTickUuid,
    opinions.difficulty,
    providerCorrection,
  );
  return {
    target: [opinions.boardType, opinions.climbUuid, opinions.angle, opinions.userId],
    set: {
      rating: merged(opinions.rating, stars),
      ratingUpdatedAt: merged(opinions.ratingUpdatedAt, stars),
      ratingOrigin: merged(opinions.ratingOrigin, stars),
      ratingTickUuid: merged(opinions.ratingTickUuid, stars),
      ratingKilterId: merged(opinions.ratingKilterId, stars),
      difficulty: merged(opinions.difficulty, grade),
      difficultyUpdatedAt: merged(opinions.difficultyUpdatedAt, grade),
      difficultyOrigin: merged(opinions.difficultyOrigin, grade),
      difficultyTickUuid: merged(opinions.difficultyTickUuid, grade),
      difficultyKilterId: merged(opinions.difficultyKilterId, grade),
      difficultyStatus: merged(opinions.difficultyStatus, grade),
      difficultyBoardId: merged(opinions.difficultyBoardId, grade),
      updatedAt: sql`clock_timestamp() AT TIME ZONE 'UTC'`,
    },
    setWhere: sql`(${stars} OR ${grade})`,
  };
}

/** Call inside the tick transaction, after acquiring acquireUserTickMutationLock. */
export async function upsertClimbOpinion(tx: OpinionTransaction, edit: ClimbOpinionEdit): Promise<boolean> {
  const row = buildClimbOpinionValues(edit);
  if (!row.ratingUpdatedAt && !row.difficultyUpdatedAt) {
    return false;
  }
  const changed = await tx
    .insert(opinions)
    .values(row)
    .onConflictDoUpdate(climbOpinionConflict())
    .returning({ id: opinions.id });
  return changed.length !== 0;
}

/** Check the canonical angle and its aliases under the user's tick mutation lock. */
export async function hasRemainingClimbTick(tx: Pick<OpinionTransaction, 'select'>, key: ClimbOpinionKey) {
  const aliases = tx
    .select({ uuid: boardClimbAliases.aliasUuid })
    .from(boardClimbAliases)
    .where(and(eq(boardClimbAliases.boardType, key.boardType), eq(boardClimbAliases.canonicalUuid, key.climbUuid)));
  // Traverse backwards from the root once, using the canonical index.
  // UNION also makes self-aliases and corrupt cycles finite.
  const family =
    key.boardType === 'moonboard'
      ? sql`(WITH RECURSIVE family(uuid) AS (
        SELECT ${key.climbUuid}::text
        UNION
        SELECT a.alias_uuid FROM family f JOIN board_climb_aliases a
          ON a.board_type = 'moonboard' AND a.canonical_uuid = f.uuid
      ) SELECT uuid FROM family)`
      : aliases;
  const [remaining] = await tx
    .select({ id: boardseshTicks.id })
    .from(boardseshTicks)
    .where(
      and(
        eq(boardseshTicks.userId, key.userId),
        eq(boardseshTicks.boardType, key.boardType),
        or(eq(boardseshTicks.climbUuid, key.climbUuid), inArray(boardseshTicks.climbUuid, family)),
        eq(boardseshTicks.angle, key.angle),
        isNull(boardseshTicks.kilterDetachedAt),
      ),
    )
    .limit(1);
  return !!remaining;
}

/**
 * Call after deleting the complete logical tick (including twins) or moving
 * it to another angle. The transaction's user lock prevents a concurrent save
 * between this check and the withdrawal. An automatic withdrawal without a
 * decision time keeps each last vote's clock. The same vote cannot replay,
 * but a subsequent vote delivered after a slow sync still counts.
 */
export async function withdrawClimbOpinionIfNoTicks(
  tx: OpinionTransaction,
  key: ClimbOpinionKey,
  decidedAt?: Date,
): Promise<boolean> {
  if (await hasRemainingClimbTick(tx, key)) {
    return false;
  }
  // An angle move has its own bounded decision time. A delete or import
  // can arrive much later than the action and has no such timestamp.
  const withdrawal = decidedAt
    ? buildClimbOpinionValues({ ...key, origin: 'native', rating: null, difficulty: null, decidedAt })
    : key;
  const keepClock = (clock: SQL, column: PgColumn) =>
    decidedAt ? sql`GREATEST(${clock}, ${excluded(column)})` : sql`NULLIF(${clock}, '-infinity'::timestamptz)`;
  const { target } = climbOpinionConflict();
  await tx
    .insert(opinions)
    .values(withdrawal)
    .onConflictDoUpdate({
      target,
      set: {
        rating: null,
        ratingOrigin: 'native',
        ratingKilterId: null,
        ratingTickUuid: null,
        ratingUpdatedAt: keepClock(ratingClock, opinions.ratingUpdatedAt),
        difficulty: null,
        difficultyOrigin: 'native',
        difficultyKilterId: null,
        difficultyTickUuid: null,
        difficultyUpdatedAt: keepClock(difficultyClock, opinions.difficultyUpdatedAt),
        difficultyStatus: null,
        difficultyBoardId: null,
        updatedAt: sql`clock_timestamp() AT TIME ZONE 'UTC'`,
      },
    });
  return true;
}
