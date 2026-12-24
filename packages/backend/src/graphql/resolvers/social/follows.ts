import { requestPrivacyFollow, removePrivacyFollow } from '../privacy';
import { eq, and, count } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, applyRateLimit, validateInput } from '../shared/helpers';
import { FollowInputSchema, FollowListInputSchema } from '../../../validation/schemas';
import { batchEnrichUserProfiles } from './helpers';
import { blockStanding } from '../../../services/block-checks';
import { canViewUserActivity, getPrivacySettings, notBlockedCondition } from '../../../services/privacy';

export const socialFollowQueries = {
  /**
   * Get followers of a user
   */
  followers: async (
    _: unknown,
    { input }: { input: { userId: string; limit?: number; offset?: number } },
    ctx: ConnectionContext,
  ) => {
    const validatedInput = validateInput(FollowListInputSchema, input, 'input');
    const userId = validatedInput.userId;
    const viewerId = ctx.isAuthenticated ? ctx.userId : null;
    if (!(await canViewUserActivity(viewerId, userId))) {
      return { users: [], totalCount: 0, hasMore: false };
    }
    const limit = validatedInput.limit ?? 20;
    const offset = validatedInput.offset ?? 0;

    // The list and its count leave out anyone in a block with the viewer.
    const shownFollows = and(
      eq(dbSchema.userFollows.followingId, userId),
      notBlockedCondition(dbSchema.userFollows.followerId, viewerId),
    );

    // Get total count
    const countResult = await db.select({ count: count() }).from(dbSchema.userFollows).where(shownFollows);

    const totalCount = Number(countResult[0]?.count || 0);

    // Get followers with user info
    const results = await db
      .select({
        followerId: dbSchema.userFollows.followerId,
        userName: dbSchema.users.name,
        userImage: dbSchema.users.image,
        displayName: dbSchema.userProfiles.displayName,
        avatarUrl: dbSchema.userProfiles.avatarUrl,
      })
      .from(dbSchema.userFollows)
      .innerJoin(dbSchema.users, eq(dbSchema.userFollows.followerId, dbSchema.users.id))
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.userFollows.followerId, dbSchema.userProfiles.userId))
      .where(shownFollows)
      .orderBy(dbSchema.userFollows.createdAt, dbSchema.userFollows.followerId, dbSchema.userFollows.followingId)
      .limit(limit)
      .offset(offset);

    // Batch-fetch follower/following counts and isFollowedByMe (3 queries instead of 3N)
    const userIds = results.map((r) => r.followerId);
    const enrichments = await batchEnrichUserProfiles(userIds, ctx.isAuthenticated ? ctx.userId : undefined);

    const users = results.map((row) => {
      const enrichment = enrichments.get(row.followerId);
      return {
        id: row.followerId,
        displayName: row.displayName || row.userName || undefined,
        avatarUrl: row.avatarUrl || row.userImage || undefined,
        followerCount: enrichment?.followerCount ?? 0,
        followingCount: enrichment?.followingCount ?? 0,
        isFollowedByMe: enrichment?.isFollowedByMe ?? false,
      };
    });

    return {
      users,
      totalCount,
      hasMore: offset + users.length < totalCount,
    };
  },

  /**
   * Get users that a user is following
   */
  following: async (
    _: unknown,
    { input }: { input: { userId: string; limit?: number; offset?: number } },
    ctx: ConnectionContext,
  ) => {
    const validatedInput = validateInput(FollowListInputSchema, input, 'input');
    const userId = validatedInput.userId;
    const viewerId = ctx.isAuthenticated ? ctx.userId : null;
    if (!(await canViewUserActivity(viewerId, userId))) {
      return { users: [], totalCount: 0, hasMore: false };
    }
    const limit = validatedInput.limit ?? 20;
    const offset = validatedInput.offset ?? 0;

    // The list and its count leave out anyone in a block with the viewer.
    const shownFollows = and(
      eq(dbSchema.userFollows.followerId, userId),
      notBlockedCondition(dbSchema.userFollows.followingId, viewerId),
    );

    // Get total count
    const countResult = await db.select({ count: count() }).from(dbSchema.userFollows).where(shownFollows);

    const totalCount = Number(countResult[0]?.count || 0);

    // Get following with user info
    const results = await db
      .select({
        followingId: dbSchema.userFollows.followingId,
        userName: dbSchema.users.name,
        userImage: dbSchema.users.image,
        displayName: dbSchema.userProfiles.displayName,
        avatarUrl: dbSchema.userProfiles.avatarUrl,
      })
      .from(dbSchema.userFollows)
      .innerJoin(dbSchema.users, eq(dbSchema.userFollows.followingId, dbSchema.users.id))
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.userFollows.followingId, dbSchema.userProfiles.userId))
      .where(shownFollows)
      .orderBy(dbSchema.userFollows.createdAt, dbSchema.userFollows.followerId, dbSchema.userFollows.followingId)
      .limit(limit)
      .offset(offset);

    // Batch-fetch follower/following counts and isFollowedByMe (3 queries instead of 3N)
    const userIds = results.map((r) => r.followingId);
    const enrichments = await batchEnrichUserProfiles(userIds, ctx.isAuthenticated ? ctx.userId : undefined);

    const users = results.map((row) => {
      const enrichment = enrichments.get(row.followingId);
      return {
        id: row.followingId,
        displayName: row.displayName || row.userName || undefined,
        avatarUrl: row.avatarUrl || row.userImage || undefined,
        followerCount: enrichment?.followerCount ?? 0,
        followingCount: enrichment?.followingCount ?? 0,
        isFollowedByMe: enrichment?.isFollowedByMe ?? false,
      };
    });

    return {
      users,
      totalCount,
      hasMore: offset + users.length < totalCount,
    };
  },

  /**
   * Check if the current user follows a specific user
   */
  isFollowing: async (
    _: unknown,
    { userId: targetUserId }: { userId: string },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    const myUserId = ctx.userId!;

    const [result] = await db
      .select({ count: count() })
      .from(dbSchema.userFollows)
      .where(and(eq(dbSchema.userFollows.followerId, myUserId), eq(dbSchema.userFollows.followingId, targetUserId)));

    return Number(result?.count || 0) > 0;
  },

  /**
   * Get a public user profile by ID
   */
  publicProfile: async (_: unknown, { userId }: { userId: string }, ctx: ConnectionContext) => {
    // Get user and profile
    const users = await db
      .select({
        id: dbSchema.users.id,
        name: dbSchema.users.name,
        image: dbSchema.users.image,
        displayName: dbSchema.userProfiles.displayName,
        avatarUrl: dbSchema.userProfiles.avatarUrl,
        instagramUrl: dbSchema.userProfiles.instagramUrl,
      })
      .from(dbSchema.users)
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
      .where(eq(dbSchema.users.id, userId))
      .limit(1);

    if (users.length === 0) {
      return null;
    }

    const user = users[0];
    const viewerId = ctx.isAuthenticated ? ctx.userId : null;
    const [canViewActivity, privacy, { isBlockedByMe, isMissing }] = await Promise.all([
      canViewUserActivity(viewerId, userId),
      getPrivacySettings(userId),
      blockStanding(viewerId, userId),
    ]);
    if (isMissing) {
      return null;
    }

    // Batch-fetch counts (single user, but uses same efficient pattern)
    const enrichments = await batchEnrichUserProfiles([userId], ctx.isAuthenticated ? ctx.userId : undefined);
    const enrichment = enrichments.get(userId);

    return {
      id: user.id,
      displayName: user.displayName || user.name || undefined,
      avatarUrl: user.avatarUrl || user.image || undefined,
      instagramUrl: canViewActivity ? (user.instagramUrl ?? null) : null,
      followerCount: canViewActivity ? (enrichment?.followerCount ?? 0) : 0,
      followingCount: canViewActivity ? (enrichment?.followingCount ?? 0) : 0,
      isPrivate: privacy.isPrivate,
      canViewActivity,
      isFollowedByMe: enrichment?.isFollowedByMe ?? false,
      isBlockedByMe,
    };
  },
};

export const socialFollowMutations = {
  /**
   * Follow a user (idempotent). True when the caller now follows them; false
   * when the account is private and the call only left a follow request, so an
   * installed client that reads the result never shows the requester as
   * following.
   */
  followUser: async (
    _: unknown,
    { input }: { input: { userId: string } },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'followUser');

    const validatedInput = validateInput(FollowInputSchema, input, 'input');
    const myUserId = ctx.userId!;
    const targetUserId = validatedInput.userId;

    return (await requestPrivacyFollow(myUserId, targetUserId)) === 'following';
  },

  /**
   * Unfollow a user
   */
  unfollowUser: async (
    _: unknown,
    { input }: { input: { userId: string } },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'unfollowUser');

    const validatedInput = validateInput(FollowInputSchema, input, 'input');
    const myUserId = ctx.userId!;
    const targetUserId = validatedInput.userId;

    await removePrivacyFollow(myUserId, targetUserId);

    return true;
  },
};
