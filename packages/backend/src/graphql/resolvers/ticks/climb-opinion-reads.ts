import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { climbOpinionReadsEnabled, resolveCanonicalClimbUuid, resolvedAliasUuid } from '@boardsesh/db/queries';
import { boardClimbAliases, boardClimbRatings as ratings, boardseshTicks as ticks } from '@boardsesh/db/schema';
import type { ClimbOpinion, ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { GetMyClimbOpinionSchema } from '../../../validation/schemas';
import { requireAuthenticated, validateInput } from '../shared/helpers';
import { boardClimbRatingsJoinCondition, effectiveQualityExpr } from '../shared/sql-expressions';

// Kilter can detach its own vote while the other field is a local opinion.
// Project each field independently and retain the withdrawal clocks on pulls.
// A legacy Kilter row without a verified decision time is not a current vote.
const quality = sql<number | null>`CASE WHEN ${ratings.ratingUpdatedAt} IS NOT NULL
  AND (${ratings.kilterDetachedAt} IS NULL OR ${ratings.ratingOrigin} <> 'kilter_pull')
  THEN ${ratings.rating} END`;
const difficulty = sql<
  number | null
>`CASE WHEN ${ratings.kilterDetachedAt} IS NULL OR ${ratings.difficultyOrigin} <> 'kilter_pull'
  THEN ${ratings.difficulty} END`;

// Keep exact, fixed-width microseconds on both paths. A provider can
// detach and relink without changing either vote's decision timestamp.
const revision = sql<string>`to_char(${ratings.updatedAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
export const syncTickClimbUuid = sql`COALESCE((SELECT ${resolvedAliasUuid} FROM board_climb_aliases
  WHERE board_type = t.board_type AND alias_uuid = t.climb_uuid), t.climb_uuid)`;
export const syncOpinionColumns = sql`user_id, board_type, climb_uuid, angle, ${quality} AS quality, ${difficulty} AS difficulty,
  rating_updated_at AT TIME ZONE 'UTC' AS rating_updated_at,
  difficulty_updated_at AT TIME ZONE 'UTC' AS difficulty_updated_at, ${revision} AS updated_at`;

export async function getMyClimbOpinion(
  _: unknown,
  args: Pick<ClimbOpinion, 'boardType' | 'climbUuid' | 'angle'>,
  ctx: ConnectionContext,
): Promise<ClimbOpinion | null> {
  requireAuthenticated(ctx);
  const { boardType, climbUuid, angle } = validateInput(GetMyClimbOpinionSchema, args, 'input');
  if (!climbOpinionReadsEnabled()) {
    return null;
  }

  const canonicalUuid = await resolveCanonicalClimbUuid(db, boardType, climbUuid);
  const [row] = await db
    .select({
      quality,
      difficulty,
      ratingUpdatedAt: ratings.ratingUpdatedAt,
      difficultyUpdatedAt: ratings.difficultyUpdatedAt,
      updatedAt: revision,
    })
    .from(ratings)
    .where(
      and(
        eq(ratings.userId, ctx.userId!),
        eq(ratings.boardType, boardType),
        eq(ratings.climbUuid, canonicalUuid),
        eq(ratings.angle, angle),
      ),
    )
    .limit(1);

  // An enabled, empty opinion must blank the last angle's untouched fields.
  return {
    boardType,
    climbUuid: canonicalUuid,
    angle,
    quality: row?.quality ?? null,
    difficulty: row?.difficulty ?? null,
    ratingUpdatedAt: row?.ratingUpdatedAt?.toISOString() ?? null,
    difficultyUpdatedAt: row?.difficultyUpdatedAt?.toISOString() ?? null,
    updatedAt: row?.updatedAt ?? null,
  };
}

// Preserve the existing metadata and grade joins, including their table
// name, while resolving MoonBoard redirects to the same ID as syncTicks.
export function ownerClimbAliases(boardType: string) {
  if (boardType !== 'moonboard') {
    return boardClimbAliases;
  }
  return db
    .select({
      boardType: boardClimbAliases.boardType,
      aliasUuid: boardClimbAliases.aliasUuid,
      canonicalUuid: resolvedAliasUuid.as('canonical_uuid'),
    })
    .from(boardClimbAliases)
    .as('board_climb_aliases');
}

// Older logs retain the retired ID. Clients can request history by either ID.
export function matchesOwnerClimb(boardType: string, climbUuids: string[]) {
  const direct = or(inArray(ticks.climbUuid, climbUuids), inArray(boardClimbAliases.canonicalUuid, climbUuids))!;
  if (boardType !== 'moonboard') {
    return direct;
  }
  // A client with a stale catalogue can also filter by an intermediate ID.
  const roots = db
    .select({ uuid: resolvedAliasUuid })
    .from(boardClimbAliases)
    .where(and(eq(boardClimbAliases.boardType, boardType), inArray(boardClimbAliases.aliasUuid, climbUuids)));
  return or(direct, inArray(sql`COALESCE(${boardClimbAliases.canonicalUuid}, ${ticks.climbUuid})`, roots))!;
}

/** Piggyback on the existing one-to-one join only for authenticated logbooks. */
export function ownerTickOpinions() {
  if (!climbOpinionReadsEnabled()) {
    return {
      join: boardClimbRatingsJoinCondition,
      fields: { effectiveQuality: effectiveQualityExpr, currentOpinion: sql<ClimbOpinion | null>`NULL` },
    };
  }
  return {
    join: and(
      eq(ticks.userId, ratings.userId),
      eq(ticks.boardType, ratings.boardType),
      eq(ticks.angle, ratings.angle),
      eq(ratings.climbUuid, sql`COALESCE(${boardClimbAliases.canonicalUuid}, ${ticks.climbUuid})`),
    ),
    fields: {
      effectiveQuality: effectiveQualityExpr,
      currentOpinion: sql<ClimbOpinion>`json_build_object(
        'boardType', ${ticks.boardType}, 'climbUuid', COALESCE(${boardClimbAliases.canonicalUuid}, ${ticks.climbUuid}), 'angle', ${ticks.angle},
        'quality', ${quality}, 'difficulty', ${difficulty},
        'ratingUpdatedAt', ${ratings.ratingUpdatedAt}, 'difficultyUpdatedAt', ${ratings.difficultyUpdatedAt},
        'updatedAt', ${revision}
      )`,
    },
  };
}
