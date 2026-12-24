import { and, eq, inArray, isNotNull, notExists, or, type SQL, type SQLWrapper } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { notBlockedCondition } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';

/**
 * The block rule for code that holds two ids and no page of rows
 * (docs/product/blocking.md). A query over rows uses `notBlockedCondition`.
 */

type SelectExecutor = Pick<typeof db, 'select'>;

const queryBuilder = new QueryBuilder();

/** The rows, one or two, in which these two block each other. */
function blocksBetween(firstUserId: string, secondUserId: string) {
  const { blockerId, blockedId } = schema.userBlocks;
  return or(
    and(eq(blockerId, firstUserId), eq(blockedId, secondUserId)),
    and(eq(blockerId, secondUserId), eq(blockedId, firstUserId)),
  );
}

/** Whether either climber blocks the other. A signed-out reader is in no block. */
export async function isBlockedBetween(
  firstUserId: string | null | undefined,
  secondUserId: string | null | undefined,
  executor: SelectExecutor = db,
): Promise<boolean> {
  if (!firstUserId || !secondUserId || firstUserId === secondUserId) {
    return false;
  }
  const [block] = await executor
    .select({ blockerId: schema.userBlocks.blockerId })
    .from(schema.userBlocks)
    .where(blocksBetween(firstUserId, secondUserId))
    .limit(1);
  return !!block;
}

/** Of these accounts, the ones in no block with `userId`, in either direction. One query for the page. */
export async function userIdsNotBlockedWith(userId: string, candidateIds: readonly string[]): Promise<Set<string>> {
  if (candidateIds.length === 0) {
    return new Set();
  }
  const rows = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(inArray(schema.users.id, [...candidateIds]), notBlockedCondition(schema.users.id, userId)));
  return new Set(rows.map((row) => row.id));
}

/** Whether `blockerId` blocks `blockedId`, in that direction only. */
export async function hasBlocked(
  blockerId: string,
  blockedId: string,
  executor: SelectExecutor = db,
): Promise<boolean> {
  const [block] = await executor
    .select({ blockedId: schema.userBlocks.blockedId })
    .from(schema.userBlocks)
    .where(and(eq(schema.userBlocks.blockerId, blockerId), eq(schema.userBlocks.blockedId, blockedId)))
    .limit(1);
  return !!block;
}

/**
 * How an account stands for a viewer who opens it by its id. Someone the viewer
 * blocks still answers with a name and a face, so the block can be lifted from
 * there, and that holds when the two block each other: a missing profile would
 * tell the viewer they are blocked. Otherwise an account that blocks the viewer
 * is a missing one to them.
 */
export async function blockStanding(
  viewerId: string | null | undefined,
  userId: string,
): Promise<{ isBlockedByMe: boolean; isMissing: boolean }> {
  if (!viewerId || viewerId === userId) {
    return { isBlockedByMe: false, isMissing: false };
  }
  const blocks = await db
    .select({ blockerId: schema.userBlocks.blockerId })
    .from(schema.userBlocks)
    .where(blocksBetween(viewerId, userId));
  const isBlockedByMe = blocks.some((block) => block.blockerId === viewerId);
  return { isBlockedByMe, isMissing: blocks.length > 0 && !isBlockedByMe };
}

/**
 * The setter names of the accounts `matchesAccount` picks: the names on climbs
 * they set, and their linked board logins. As a subquery, for a list of setter
 * names to leave out or a `setter_follows` row to match.
 */
export function setterNamesOf(matchesAccount: (userIdColumn: SQLWrapper) => SQL) {
  return queryBuilder
    .select({ setterUsername: schema.boardClimbs.setterUsername })
    .from(schema.boardClimbs)
    .where(
      and(
        // Implied by any match on an id. Spelled out for the partial index on it.
        isNotNull(schema.boardClimbs.userId),
        matchesAccount(schema.boardClimbs.userId),
        isNotNull(schema.boardClimbs.setterUsername),
      ),
    )
    .union(
      queryBuilder
        .select({ setterUsername: schema.userBoardMappings.boardUsername })
        .from(schema.userBoardMappings)
        .where(and(matchesAccount(schema.userBoardMappings.userId), isNotNull(schema.userBoardMappings.boardUsername))),
    );
}

/**
 * The session half of the block rule in `resourceAccessCondition`, for one
 * resource: its host and this climber block one another, and the climber never
 * joined. A board is a place, so a block never shuts anyone out of one.
 */
export async function isShutOutByBlock(
  resource: { kind: 'board' | 'session'; resourceId: string; ownerId: string | null },
  viewerId: string | null | undefined,
  executor: SelectExecutor = db,
): Promise<boolean> {
  if (resource.kind !== 'session' || !viewerId || !resource.ownerId) {
    return false;
  }
  const [block] = await executor
    .select({ blockerId: schema.userBlocks.blockerId })
    .from(schema.userBlocks)
    .where(
      and(
        blocksBetween(resource.ownerId, viewerId),
        notExists(
          queryBuilder
            .select({ userId: schema.boardSessionParticipants.userId })
            .from(schema.boardSessionParticipants)
            .where(
              and(
                eq(schema.boardSessionParticipants.sessionId, resource.resourceId),
                eq(schema.boardSessionParticipants.userId, viewerId),
              ),
            ),
        ),
      ),
    )
    .limit(1);
  return !!block;
}
