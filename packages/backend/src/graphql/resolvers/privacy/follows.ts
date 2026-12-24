import { and, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { blockStanding, isBlockedBetween } from '../../../services/block-checks';
import { getPrivacySettings, isApprovedFollower } from '../../../services/privacy';
import { publishSocialEvent } from '../../../events';
import { deleteFollowRequestNotifications, lockFollowRequestPair } from '../../../events/follow-request-notifications';
import { logger } from '../../../utils/logger';
import { notFound } from './errors';

/**
 * Following an account, private or public. Every path that makes or removes a
 * follow goes through here, `followUser` from installed clients included.
 */

export async function publishFollow(
  followerId: string,
  followingId: string,
  { fromApproval = false }: { fromApproval?: boolean } = {},
): Promise<void> {
  await publishSocialEvent({
    type: 'follow.created',
    actorId: followerId,
    entityType: 'user',
    entityId: followingId,
    timestamp: Date.now(),
    // An approval is the account owner's own tap: telling them "X started
    // following you" right after it would only echo what they just did.
    metadata: { followedUserId: followingId, ...(fromApproval ? { fromFollowRequestApproval: 'true' } : {}) },
  }).catch((error: unknown) => logger.error('[Privacy] follow event failed', { error }));
}
export async function getPrivacyRelationship(viewerId: string | null | undefined, userId: string) {
  const [subject] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!subject || (await blockStanding(viewerId, userId)).isMissing) {
    notFound();
  }
  const [settings, isFollowing, requests] = await Promise.all([
    getPrivacySettings(userId),
    isApprovedFollower(viewerId, userId),
    viewerId
      ? db
          .select()
          .from(schema.userFollowRequests)
          .where(
            and(eq(schema.userFollowRequests.requesterId, viewerId), eq(schema.userFollowRequests.recipientId, userId)),
          )
          .limit(1)
      : Promise.resolve([]),
  ]);
  return { userId, isPrivate: settings.isPrivate, isFollowing, requestPending: requests.length > 0 && !isFollowing };
}
async function publishFollowRequest(requesterId: string, recipientId: string): Promise<void> {
  // entityId is the requester, so each request is its own inbox row with its
  // own Approve and Decline, rather than one group for every requester.
  await publishSocialEvent({
    type: 'follow.requested',
    actorId: requesterId,
    entityType: 'user',
    entityId: requesterId,
    timestamp: Date.now(),
    metadata: { recipientUserId: recipientId },
  }).catch((error: unknown) => logger.error('[Privacy] follow request event failed', { error }));
}
/**
 * What a follow attempt did. `following`: the follow exists (made now or
 * earlier). `requested`: the account is private, so only a request exists and
 * the requester must not be shown as following.
 */
export type PrivacyFollowOutcome = 'following' | 'requested';
/** Used by legacy followUser too: an old client cannot skip private approval. */
export async function requestPrivacyFollow(followerId: string, followingId: string): Promise<PrivacyFollowOutcome> {
  if (followerId === followingId) {
    throw new GraphQLError('Cannot follow yourself', { extensions: { code: 'BAD_USER_INPUT' } });
  }
  let createdFollow = false;
  let createdRequest = false;
  let outcome: PrivacyFollowOutcome = 'following';
  await db.transaction(async (transaction) => {
    // Pair lock before the users row lock: see lockFollowRequestPair.
    await lockFollowRequestPair(transaction, followerId, followingId);
    const [subject] = await transaction
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, followingId))
      .for('update');
    // Read under the pair lock, which a block takes too: whichever comes second
    // sees the other.
    if (!subject || (await isBlockedBetween(followerId, followingId, transaction))) {
      notFound();
    }
    const [profile] = await transaction
      .select()
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, followingId))
      .limit(1);
    const [existing] = await transaction
      .select()
      .from(schema.userFollows)
      .where(and(eq(schema.userFollows.followerId, followerId), eq(schema.userFollows.followingId, followingId)))
      .limit(1);
    if (existing) {
      return;
    }
    if (profile?.isPrivate) {
      outcome = 'requested';
      const inserted = await transaction
        .insert(schema.userFollowRequests)
        .values({ requesterId: followerId, recipientId: followingId })
        .onConflictDoNothing()
        .returning({ requesterId: schema.userFollowRequests.requesterId });
      createdRequest = inserted.length > 0;
    } else {
      const inserted = await transaction
        .insert(schema.userFollows)
        .values({ followerId, followingId })
        .onConflictDoNothing()
        .returning({ id: schema.userFollows.id });
      createdFollow = inserted.length > 0;
      // The account is public now, so any older request became a follow: its
      // inbox row has nothing left to answer.
      await transaction
        .delete(schema.userFollowRequests)
        .where(
          and(
            eq(schema.userFollowRequests.requesterId, followerId),
            eq(schema.userFollowRequests.recipientId, followingId),
          ),
        );
      await deleteFollowRequestNotifications(followerId, followingId, transaction);
    }
  });
  // The follower's own client refreshes its caches after the mutation.
  if (createdFollow) {
    await publishFollow(followerId, followingId);
  }
  if (createdRequest) {
    await publishFollowRequest(followerId, followingId);
  }
  return outcome;
}
/**
 * Unfollow or remove a follower, retaining a hidden request notification for
 * its day-long dedup window.
 */
export async function removePrivacyFollow(followerId: string, followingId: string): Promise<void> {
  await db.transaction(async (transaction) => {
    // Same recipient lock as approval and account visibility, so a racing approval cannot recreate access.
    await transaction
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, followingId))
      .for('update');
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
  });
}

/** Say yes to a waiting request. Nothing waiting (declined, taken back, or a block since) leaves nothing to approve. */
export async function approvePrivacyFollowRequest(requesterId: string, recipientId: string): Promise<void> {
  let accepted = false;
  await db.transaction(async (transaction) => {
    // Pair lock before the users row lock: see lockFollowRequestPair.
    await lockFollowRequestPair(transaction, requesterId, recipientId);
    await transaction
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, recipientId))
      .for('update');
    const requests = await transaction
      .delete(schema.userFollowRequests)
      .where(
        and(
          eq(schema.userFollowRequests.requesterId, requesterId),
          eq(schema.userFollowRequests.recipientId, recipientId),
        ),
      )
      .returning();
    await deleteFollowRequestNotifications(requesterId, recipientId, transaction);
    if (!requests.length) {
      return;
    }
    const inserted = await transaction
      .insert(schema.userFollows)
      .values({ followerId: requesterId, followingId: recipientId })
      .onConflictDoNothing()
      .returning();
    accepted = inserted.length > 0;
  });
  if (accepted) {
    await publishFollow(requesterId, recipientId, { fromApproval: true });
  }
}
