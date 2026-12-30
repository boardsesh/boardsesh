import { and, eq, inArray, or, type SQL } from 'drizzle-orm';
import type { SerialPlanDb } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { resourceAccessCondition } from '../../../services/privacy';

/**
 * The `user_boards` rows that are "my boards": the ones the user owns, plus
 * the ones they follow and can still open. A followed board its owner removed
 * them from, or made Only me, drops out; the follow row stays, so a re-invite
 * brings it back. `myBoards` and `newBenchmarksForMe` both read boards this way.
 *
 * Not deleted and spray-wall listing rules are the caller's predicates.
 */
export async function myBoardsMembershipCondition(userId: string, executor: SerialPlanDb = db): Promise<SQL> {
  const followed = await executor
    .select({ boardUuid: dbSchema.boardFollows.boardUuid })
    .from(dbSchema.boardFollows)
    .where(eq(dbSchema.boardFollows.userId, userId));
  const followedUuids = followed.map((follow) => follow.boardUuid);

  const ownerCondition = eq(dbSchema.userBoards.ownerId, userId);
  if (followedUuids.length === 0) {
    return ownerCondition;
  }
  return or(
    ownerCondition,
    and(
      inArray(dbSchema.userBoards.uuid, followedUuids),
      resourceAccessCondition('board', dbSchema.userBoards.uuid, userId),
    ),
  )!;
}
