import { and, count, eq, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAliases, userClimbLater } from '@boardsesh/db/schema';
import { findCanonicalClimbUuid, resolvedAliasUuid } from '@boardsesh/db/queries';

/**
 * The most saves a climber can hold, and the most `myClimbLater` returns: one
 * number, so every save is always returned. It counts rows, those of climbs sent
 * since included.
 */
export const CLIMB_LATER_LIMIT = 5_000;

/** The pool or an open transaction. */
type SaveDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Matches every save of one climb on a board, under whichever duplicate's uuid it
 * was made. A chain of aliases that never ends has no canonical climb: the read
 * keeps such a save under its own uuid, and so does this.
 */
export async function savesOfClimb(database: SaveDb, userId: string, boardType: string, climbUuid: string) {
  const canonicalUuid = (await findCanonicalClimbUuid(database, boardType, climbUuid)) ?? climbUuid;
  const savedCanonicalUuid = sql`COALESCE((
    SELECT ${resolvedAliasUuid} FROM ${boardClimbAliases}
    WHERE ${and(
      eq(boardClimbAliases.boardType, userClimbLater.boardType),
      eq(boardClimbAliases.aliasUuid, userClimbLater.climbUuid),
    )}
  ), ${userClimbLater.climbUuid})`;
  return and(
    eq(userClimbLater.userId, userId),
    eq(userClimbLater.boardType, boardType),
    sql`${savedCanonicalUuid} = ${canonicalUuid}`,
  );
}

/**
 * Refuses a climb that would be one more than the limit. One already saved, under
 * its own uuid or a duplicate's, can always be saved again. Old saves are never
 * deleted to make room. Two saves at once can both see the last place free, which
 * is fine: the limit bounds the reads, it is not a promise.
 */
export async function refuseWhenFull(database: SaveDb, userId: string, boardType: string, climbUuid: string) {
  const [held] = await database
    .select({ saves: count() })
    .from(userClimbLater)
    .where(eq(userClimbLater.userId, userId));
  if ((held?.saves ?? 0) < CLIMB_LATER_LIMIT) {
    return;
  }
  const [saved] = await database
    .select({ id: userClimbLater.id })
    .from(userClimbLater)
    .where(await savesOfClimb(database, userId, boardType, climbUuid))
    .limit(1);
  if (!saved) {
    throw new GraphQLError(
      `Climb later is full. It holds ${CLIMB_LATER_LIMIT.toLocaleString('en-US')} climbs, counting ones you have sent since.`,
      { extensions: { code: 'CLIMB_LATER_FULL', maxClimbs: CLIMB_LATER_LIMIT } },
    );
  }
}
