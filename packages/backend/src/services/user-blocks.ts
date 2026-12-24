import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { deleteFollowRequestNotifications, lockFollowRequestPair } from '../events/follow-request-notifications';
import { hasBlocked, setterNamesOf } from './block-checks';

/**
 * One climber blocking another (docs/product/blocking.md).
 *
 * This file holds the writes and the climber's own block list. Reads hide the
 * two from each other through `notBlockedCondition`, which the shared
 * visibility conditions carry, and `block-checks.ts` answers for one pair.
 */

type BlockTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A block list longer than this is cut: nobody scrolls that far, and it bounds the answer. */
const BLOCK_LIST_LIMIT = 1000;

/**
 * Block an account, and take back what the two held of each other. Repeating it
 * changes nothing. Returns false when there is no such account to block: it does
 * not exist, or it already blocks the caller, for whom it no longer exists.
 */
export async function blockUser(blockerId: string, blockedId: string): Promise<boolean> {
  return db.transaction(async (transaction) => {
    // Both directions, in one order whoever blocks first, and before any row
    // lock: see lockFollowRequestPair. A follow in flight waits here and then
    // reads the block.
    const directions = [
      [blockerId, blockedId],
      [blockedId, blockerId],
    ].sort(([first], [second]) => (first < second ? -1 : 1));
    for (const [requesterId, recipientId] of directions) {
      await lockFollowRequestPair(transaction, requesterId, recipientId);
    }
    if (await hasBlocked(blockerId, blockedId, transaction)) {
      return true;
    }
    const [account] = await transaction
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, blockedId))
      .limit(1);
    if (!account || (await hasBlocked(blockedId, blockerId, transaction))) {
      return false;
    }
    await transaction.insert(schema.userBlocks).values({ blockerId, blockedId }).onConflictDoNothing();
    for (const [holderId, otherId] of directions) {
      await removeFollows(transaction, holderId, otherId);
      await removeResourceAccess(transaction, holderId, otherId);
    }
    return true;
  });
}

/** Lift a block. Nothing it removed comes back: the two start over as strangers. */
export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  await db
    .delete(schema.userBlocks)
    .where(and(eq(schema.userBlocks.blockerId, blockerId), eq(schema.userBlocks.blockedId, blockedId)));
}

/** Who a climber blocks, latest first. Never who blocks them. */
export async function listBlockedUsers(blockerId: string) {
  const blocks = await db
    .select({
      id: schema.userBlocks.blockedId,
      displayName: sql<string | null>`COALESCE(${schema.userProfiles.displayName}, ${schema.users.name})`,
      avatarUrl: sql<string | null>`COALESCE(${schema.userProfiles.avatarUrl}, ${schema.users.image})`,
      createdAt: schema.userBlocks.createdAt,
    })
    .from(schema.userBlocks)
    .innerJoin(schema.users, eq(schema.users.id, schema.userBlocks.blockedId))
    .leftJoin(schema.userProfiles, eq(schema.userProfiles.userId, schema.userBlocks.blockedId))
    .where(eq(schema.userBlocks.blockerId, blockerId))
    .orderBy(desc(schema.userBlocks.createdAt), schema.userBlocks.blockedId)
    .limit(BLOCK_LIST_LIMIT);
  return blocks.map(({ createdAt, ...block }) => ({ ...block, blockedAt: createdAt.toISOString() }));
}

/** Every way `followerId` follows the other account: the account, a waiting request, and its setter names. */
async function removeFollows(transaction: BlockTransaction, followerId: string, followingId: string): Promise<void> {
  await transaction
    .delete(schema.userFollows)
    .where(and(eq(schema.userFollows.followerId, followerId), eq(schema.userFollows.followingId, followingId)));
  await transaction
    .delete(schema.userFollowRequests)
    .where(
      and(
        eq(schema.userFollowRequests.requesterId, followerId),
        eq(schema.userFollowRequests.recipientId, followingId),
      ),
    );
  await deleteFollowRequestNotifications(followerId, followingId, transaction);
  await transaction.delete(schema.setterFollows).where(
    and(
      eq(schema.setterFollows.followerId, followerId),
      inArray(
        schema.setterFollows.setterUsername,
        setterNamesOf((userIdColumn) => eq(userIdColumn, followingId)),
      ),
    ),
  );
}

/**
 * Take `holderId` off the other climber's boards, and drop their waiting asks.
 * An approved session grant stays: it belongs to a session they already
 * climbed in, which a block leaves alone (`resourceAccessCondition`). So does a
 * revoked row, which is the owner's own standing no.
 */
async function removeResourceAccess(transaction: BlockTransaction, holderId: string, ownerId: string): Promise<void> {
  const ownedBoards = transaction
    .select({ uuid: schema.userBoards.uuid })
    .from(schema.userBoards)
    .where(eq(schema.userBoards.ownerId, ownerId));
  const ownedSessions = transaction
    .select({ id: schema.boardSessions.id })
    .from(schema.boardSessions)
    .where(eq(schema.boardSessions.createdByUserId, ownerId));
  await transaction
    .delete(schema.resourceGrants)
    .where(
      and(
        eq(schema.resourceGrants.userId, holderId),
        ne(schema.resourceGrants.status, 'revoked'),
        or(
          and(eq(schema.resourceGrants.kind, 'board'), inArray(schema.resourceGrants.resourceId, ownedBoards)),
          and(
            eq(schema.resourceGrants.kind, 'session'),
            eq(schema.resourceGrants.status, 'pending'),
            inArray(schema.resourceGrants.resourceId, ownedSessions),
          ),
        ),
      ),
    );
  await transaction
    .delete(schema.notifications)
    .where(
      and(
        inArray(schema.notifications.type, ['board_access_requested', 'board_access_approved']),
        or(
          and(eq(schema.notifications.actorId, holderId), eq(schema.notifications.recipientId, ownerId)),
          and(eq(schema.notifications.actorId, ownerId), eq(schema.notifications.recipientId, holderId)),
        ),
      ),
    );
}
