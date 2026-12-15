import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardseshTicks, type BoardseshTick } from '../../schema/app/ascents';
import {
  boardClimbAliases,
  boardClimbRatings as opinions,
  type NewBoardClimbRating,
} from '../../schema/boards/unified';
import { difficultyIds, validDifficulties, hasLegacySourceTime } from './legacy';

type OpinionTransaction = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'insert' | 'select'>;

export type ClimbOpinionKey = Pick<BoardseshTick, 'userId' | 'boardType' | 'climbUuid' | 'angle'>;
export type ClimbOpinionEdit = ClimbOpinionKey & {
  /** Omit an untouched field, even when the tick has a prefilled value. Null withdraws. */
  rating?: number | null;
  difficulty?: number | null;
  origin?: BoardseshTick['origin'];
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
  }
  if (difficulty === null || (difficulty !== undefined && difficultyIds.has(difficulty))) {
    row.difficulty = difficulty;
    row.difficultyUpdatedAt = decidedAt;
    row.difficultyOrigin = origin;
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

const ratingClock = decisionClock(opinions.ratingUpdatedAt, sql`${opinions.rating} IS NOT NULL`);
const difficultyClock = decisionClock(
  opinions.difficultyUpdatedAt,
  sql`${opinions.difficultyGradeId} IN (${validDifficulties})`,
);

// Compare under the ON CONFLICT row lock. Allow the first metadata stamp
// at the same instant as created_at and prefer native decisions on ties.
function wins(clock: PgColumn, origin: PgColumn, existing: SQL, supplier: PgColumn, field: PgColumn): SQL {
  const incoming = excluded(clock);
  // REMOVE clears only the affected value and origin. The same provider
  // decision may reattach at its original time. Neither an explicit clear
  // nor a different record at that time can be mistaken for a replay.
  // A provider correction can retain the creation time and UUID. Compare
  // the field itself so a redelivery is a no-op, including a repeated clear.
  // For two active records, use the same UUID ordering as the Kilter fold.
  const incomingSupplier = excluded(supplier);
  return sql`(${incoming} IS NOT NULL AND (
    ${incoming} > ${existing}
    OR (${incoming} = ${existing} AND (
      ${clock} IS NULL OR (${excluded(origin)} = 'native' AND ${origin} IS DISTINCT FROM 'native')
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
export function climbOpinionConflict() {
  const stars = wins(
    opinions.ratingUpdatedAt,
    opinions.ratingOrigin,
    ratingClock,
    opinions.ratingKilterId,
    opinions.rating,
  );
  const grade = wins(
    opinions.difficultyUpdatedAt,
    opinions.difficultyOrigin,
    difficultyClock,
    opinions.difficultyKilterId,
    opinions.difficulty,
  );
  return {
    target: [opinions.boardType, opinions.climbUuid, opinions.angle, opinions.userId],
    set: {
      rating: merged(opinions.rating, stars),
      ratingUpdatedAt: merged(opinions.ratingUpdatedAt, stars),
      ratingOrigin: merged(opinions.ratingOrigin, stars),
      ratingKilterId: merged(opinions.ratingKilterId, stars),
      difficulty: merged(opinions.difficulty, grade),
      difficultyUpdatedAt: merged(opinions.difficultyUpdatedAt, grade),
      difficultyOrigin: merged(opinions.difficultyOrigin, grade),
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
  const [remaining] = await tx
    .select({ id: boardseshTicks.id })
    .from(boardseshTicks)
    .where(
      and(
        eq(boardseshTicks.userId, key.userId),
        eq(boardseshTicks.boardType, key.boardType),
        or(eq(boardseshTicks.climbUuid, key.climbUuid), inArray(boardseshTicks.climbUuid, aliases)),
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
 * between this check and the withdrawal. Keep provider IDs and both clocks
 * even on an unrated key so an older queued sync cannot resurrect either vote.
 */
export async function withdrawClimbOpinionIfNoTicks(
  tx: OpinionTransaction,
  key: ClimbOpinionKey,
  decidedAt = new Date(),
): Promise<boolean> {
  if (await hasRemainingClimbTick(tx, key)) {
    return false;
  }
  // Removing the last tick is authoritative, even if a fast device clock
  // stamped a vote in the future. Retain the high-water marks for both fields.
  const withdrawal = buildClimbOpinionValues({ ...key, origin: 'native', rating: null, difficulty: null, decidedAt });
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
        ratingUpdatedAt: sql`GREATEST(${ratingClock}, EXCLUDED.rating_updated_at)`,
        difficulty: null,
        difficultyOrigin: 'native',
        difficultyKilterId: null,
        difficultyUpdatedAt: sql`GREATEST(${difficultyClock}, EXCLUDED.difficulty_updated_at)`,
        difficultyStatus: null,
        difficultyBoardId: null,
        updatedAt: sql`clock_timestamp() AT TIME ZONE 'UTC'`,
      },
    });
  return true;
}
