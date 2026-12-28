import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { climbVideoOfferedCondition, mutualFollowCondition, notBlockedCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos, userFollows, userProfiles, users, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideo, ClimbVideoFriends } from '@boardsesh/shared-schema/generated';
import { afterCommit, type DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { captureBackendEvent } from '../../../services/analytics/posthog';
import { admitUpload } from '../../../services/hosted-beta/admission';
import { sendFriendNotice } from '../../../services/hosted-beta/friend-notices';
import { purgeDetachedVideo } from '../../../services/hosted-beta/lifecycle';
import { closeVideo, forgetOwnAudience, logForNewVideo } from '../../../services/hosted-beta/logs';
import { declineVideo } from '../../../services/hosted-beta/waiting-videos';
import { lockReachableAccount } from '../../../services/user-blocks';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { canWatch, isPostingOpen, refusal, requireNoPostingStop, requireRules, viewerOf } from './access';
import { findFittingBoard, holdBoard } from './boards';
import { ApproveClimbVideoSchema, ClimbVideoFriendsSchema, ClimbVideoIdSchema } from './input';
import { accountFields, describeClimber, listVideos } from './list';
import { requireSlot } from './room';

// A video that one climber filmed of another (docs/operations/hosted-beta.md, "A video for
// a friend"). `postClimbVideo` is where it starts. This is who it can be for, and the answer.

const MOST_WAITING = 50;
const NOBODY: ClimbVideoFriends = { climbers: [], hasMore: false };

const isApprovedBy = (id: string, friendId: string) =>
  and(eq(videos.id, id), eq(videos.userId, friendId), isNotNull(videos.filmedById));

type Answer = { tickUuid: string | null; boardUuid?: string | null };

/** For `admitUpload`: no block comes in between while the friend answers. They need not follow each other any more. */
const holdFilmer = (filmerId: string, friendId: string) => ({
  id: filmerId,
  hold: async (tx: DbTransaction) => {
    if (!(await lockReachableAccount(tx, filmerId, friendId))) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
  },
});

/** Makes it the friend's own video, on a log of theirs. Nothing when it doesn't wait for them any more. */
async function sayYes(offered: HostedBetaRow, filmerId: string, friendId: string, answer: Answer) {
  const { id } = offered;
  const fittingBoard = await findFittingBoard(answer.boardUuid, offered, friendId);
  await admitUpload(
    offered,
    friendId,
    async (tx) => {
      const boardId = await holdBoard(tx, fittingBoard);
      const { tickUuid, ownAudience } = await logForNewVideo(tx, offered, friendId, answer.tickUuid);
      const [video] = await tx
        .select({ id: videos.id })
        .from(videos)
        .where(and(eq(videos.id, id), climbVideoOfferedCondition(friendId)))
        .for('update');
      if (!video) {
        return;
      }
      await requireSlot(tx, friendId, offered);
      const [posted] = await tx
        .update(videos)
        .set({
          userId: friendId,
          filmedById: filmerId,
          awaitingSince: null,
          forUserId: null,
          postedAt: new Date(),
          tickUuid,
          boardId,
        })
        .where(eq(videos.id, id))
        .returning();
      // Up to here it was closed to everybody. From now on the log says who it is for.
      await forgetOwnAudience(tx, id);
      if (ownAudience) {
        await closeVideo(tx, id, friendId, ownAudience);
      }
      await sendFriendNotice(tx, posted, { type: 'climb_video_approved', recipientId: filmerId, actorId: friendId });
      afterCommit(tx, () => captureBackendEvent('Climb Video Live', { properties: { forFriend: true } }));
    },
    holdFilmer(filmerId, friendId),
  );
}

export const climbVideoFriendQueries = {
  climbVideoFriends: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<ClimbVideoFriends> => {
    const viewerId = viewerOf(ctx);
    if (viewerId === null || !(await isPostingOpen(ctx))) {
      return NOBODY;
    }
    await applyRateLimit(ctx, 60, 'climb-video-friends');
    const { search, limit, offset } = validateInput(ClimbVideoFriendsSchema, args);
    const name = sql<string>`COALESCE(NULLIF(${userProfiles.displayName}, ''), ${users.name}, '')`;
    const pattern = '%' + search.replace(/[%_\\]/g, '\\$&') + '%';
    const lastFilmed = sql`(SELECT MAX(filmed.created_at) FROM hosted_beta_videos filmed
      WHERE (filmed.user_id = ${viewerId} AND filmed.for_user_id = ${users.id})
        OR (filmed.filmed_by_id = ${viewerId} AND filmed.user_id = ${users.id}))`;
    const found = await db
      .select(accountFields)
      .from(userFollows)
      .innerJoin(users, eq(users.id, userFollows.followingId))
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .where(
        and(
          eq(userFollows.followerId, viewerId),
          mutualFollowCondition(users.id, viewerId),
          notBlockedCondition(users.id, viewerId),
          search ? sql`${name} ILIKE ${pattern}` : undefined,
        ),
      )
      .orderBy(sql`${lastFilmed} DESC NULLS LAST`, sql`LOWER(${name})`, users.id)
      .limit(limit + 1)
      .offset(offset);
    return { climbers: found.slice(0, limit).map(describeClimber), hasMore: found.length > limit };
  },

  climbVideosForMe: async (_: unknown, _args: unknown, ctx: ConnectionContext): Promise<ClimbVideo[]> => {
    const viewerId = viewerOf(ctx);
    if (viewerId === null || !(await canWatch(ctx))) {
      return [];
    }
    await applyRateLimit(ctx, 60, 'climb-videos-for-me');
    return listVideos(viewerId, climbVideoOfferedCondition(viewerId), { limit: MOST_WAITING, withOffered: true });
  },
};

export const climbVideoFriendMutations = {
  // From here on it is their own video, so they need for it what they need to post one.
  approveClimbVideo: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<ClimbVideo> => {
    requireAuthenticated(ctx);
    const friendId = viewerOf(ctx);
    if (friendId === null || !(await isPostingOpen(ctx))) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    await applyRateLimit(ctx, 60, 'climb-video-approve');
    const { id, ...answer } = validateInput(ApproveClimbVideoSchema, args);
    await requireNoPostingStop(friendId);
    await requireRules(friendId);
    const [offered] = await db
      .select()
      .from(videos)
      .where(and(eq(videos.id, id), climbVideoOfferedCondition(friendId)));
    if (offered?.userId) {
      await sayYes(offered, offered.userId, friendId, answer);
    }
    // Also when the reply to an earlier yes got lost, or two came at once.
    const [video] = await listVideos(friendId, isApprovedBy(id, friendId), {
      limit: 1,
      hasPosters: await canWatch(ctx),
    });
    if (!video) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    return video;
  },

  // No switch, no rules: saying no has to work always. True too when it is gone already.
  declineClimbVideo: async (_: unknown, args: { id: string }, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    const friendId = viewerOf(ctx);
    if (friendId === null) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    await applyRateLimit(ctx, 60, 'climb-video-decline');
    const id = validateInput(ClimbVideoIdSchema, args.id);
    if (await declineVideo(id, friendId)) {
      await purgeDetachedVideo(id);
      return true;
    }
    // They said yes a moment ago, maybe on another phone. Then it is up, and theirs to delete.
    const [theirs] = await db
      .select({ id: videos.id })
      .from(videos)
      .where(and(eq(videos.id, id), eq(videos.userId, friendId)));
    if (theirs) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    return true;
  },
};
