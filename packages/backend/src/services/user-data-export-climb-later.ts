import { and, asc, eq, sql } from 'drizzle-orm';
import { executeFirstRow, type DbInstance } from '@boardsesh/db/client';
import { climbDraftVisibilityCondition, sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { boardClimbAliases, boardClimbs, userClimbLater } from '@boardsesh/db/schema';
import type { BoardName } from '@boardsesh/shared-schema';
import type { ArchiveClimbLater } from './user-data-export-archive-types';

const ownSaves = (userId: string, boardType: BoardName) =>
  and(eq(userClimbLater.userId, userId), eq(userClimbLater.boardType, boardType));

const aliasJoin = and(
  eq(userClimbLater.climbUuid, boardClimbAliases.aliasUuid),
  eq(userClimbLater.boardType, boardClimbAliases.boardType),
);

/**
 * The climb behind a save. A climb on a wall the climber can no longer see, or
 * one that is somebody else's draft, keeps its row and loses its name.
 */
const climbJoin = (userId: string) =>
  and(
    eq(userClimbLater.boardType, boardClimbs.boardType),
    sql`COALESCE(${boardClimbAliases.canonicalUuid}, ${userClimbLater.climbUuid}) = ${boardClimbs.uuid}`,
    climbDraftVisibilityCondition(
      { boardType: boardClimbs.boardType, userId: boardClimbs.userId, isDraft: boardClimbs.isDraft },
      userId,
    ),
    sprayClimbVisibilityCondition({ boardType: boardClimbs.boardType, layoutId: boardClimbs.layoutId }, userId),
  );

/**
 * Whether migration 0397 has created the table. The export worker can start
 * before the migration has run. Without this every export would fail in that
 * gap, and two failed runs keep a climber from exporting until the next week.
 *
 * It asks for the table and nothing else, so an export the login may not read
 * still fails out loud.
 */
export async function climbLaterTableExists(database: DbInstance): Promise<boolean> {
  const row = await executeFirstRow<{ present: boolean }>(
    database,
    sql`SELECT to_regclass('public.user_climb_later') IS NOT NULL AS present`,
  );
  return row?.present === true;
}

/** The climber's saves on a board, counted before any are read. */
export async function climbLaterArchiveBudget(
  database: DbInstance,
  userId: string,
  boardType: BoardName,
): Promise<{ rows: number; bytes: number }> {
  const [budget] = await database
    .select({
      count: sql<string>`count(*)::text`,
      bytes: sql<string>`coalesce(sum(octet_length(coalesce(${boardClimbs.name}, ''))), 0)::text`,
    })
    .from(userClimbLater)
    .leftJoin(boardClimbAliases, aliasJoin)
    .leftJoin(boardClimbs, climbJoin(userId))
    .where(ownSaves(userId, boardType));
  return { rows: Number(budget?.count ?? 0), bytes: Number(budget?.bytes ?? 0) };
}

/** Every save as stored, those of climbs sent since included: this is the climber's record, not the list. */
export async function readArchiveClimbLater(
  database: DbInstance,
  userId: string,
  boardType: BoardName,
  limit: number,
): Promise<ArchiveClimbLater[]> {
  const saves = await database
    .select({
      id: userClimbLater.id,
      climbUuid: userClimbLater.climbUuid,
      canonicalClimbUuid: boardClimbAliases.canonicalUuid,
      climbName: boardClimbs.name,
      angle: userClimbLater.angle,
      isMirror: userClimbLater.isMirror,
      savedAt: userClimbLater.savedAt,
      createdAt: userClimbLater.createdAt,
      updatedAt: userClimbLater.updatedAt,
    })
    .from(userClimbLater)
    .leftJoin(boardClimbAliases, aliasJoin)
    .leftJoin(boardClimbs, climbJoin(userId))
    .where(ownSaves(userId, boardType))
    .orderBy(asc(userClimbLater.savedAt), asc(userClimbLater.id))
    .limit(limit);
  return saves.map((save) => ({
    ...save,
    id: String(save.id),
    savedAt: save.savedAt.toISOString(),
    createdAt: save.createdAt.toISOString(),
    updatedAt: save.updatedAt.toISOString(),
  }));
}
