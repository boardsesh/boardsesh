import { and, eq } from 'drizzle-orm';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type {
  ClimbVideo,
  ClimbVideoBoardChoices,
  ClimbVideoAccess,
  ClimbVideoPlayback,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { signPlayback } from '../../../services/hosted-beta/playback-links';
import { acceptedRulesVersion, countsAsAccepted } from '../../../services/hosted-beta/rules';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { canWatch, isPostingOpen, isPostingStopped, refusal, viewerOf } from './access';
import { listFittingBoards, NO_BOARDS } from './boards';
import { ClimbTargetSchema, ClimbVideoIdSchema, FittingBoardsSchema } from './input';
import { listVideos } from './list';

const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
/**
 * Both lists together. Whoever is signed out is counted by IP address, and at a gym
 * many phones can share one. It keeps the database free. It does not stop anybody
 * from collecting public videos.
 */
const LISTS_A_MINUTE = 300;

export const climbVideoQueries = {
  climbVideoAccess: async (_: unknown, _args: unknown, ctx: ConnectionContext): Promise<ClimbVideoAccess> => {
    const viewerId = viewerOf(ctx);
    const [isOpen, isWatchable, postingStopped, acceptedVersion] = await Promise.all([
      isPostingOpen(ctx),
      canWatch(ctx),
      viewerId !== null && isPostingStopped(viewerId),
      viewerId === null ? null : acceptedRulesVersion(viewerId),
    ]);
    return {
      canPost: isOpen && !postingStopped,
      canWatch: isWatchable,
      postingStopped,
      rulesAccepted: countsAsAccepted(acceptedVersion),
      rulesVersion: CLIMB_VIDEO_RULES_VERSION,
    };
  },

  climbVideos: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<ClimbVideo[]> => {
    if (!(await canWatch(ctx))) {
      return [];
    }
    await applyRateLimit(ctx, LISTS_A_MINUTE, 'climb-video-list');
    const { boardName, climbUuid } = validateInput(ClimbTargetSchema, args);
    const onClimb = and(eq(videos.boardName, boardName), eq(videos.climbUuid, climbUuid));
    return listVideos(viewerOf(ctx), onClimb, { limit: PAGE_SIZE });
  },

  userVideos: async (
    _: unknown,
    { userId, limit, offset }: { userId: string; limit?: number | null; offset?: number | null },
    ctx: ConnectionContext,
  ): Promise<ClimbVideo[]> => {
    if (!(await canWatch(ctx))) {
      return [];
    }
    await applyRateLimit(ctx, LISTS_A_MINUTE, 'climb-video-list');
    return listVideos(viewerOf(ctx), eq(videos.userId, userId), {
      limit: Math.min(Math.max(limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE),
      offset: Math.max(offset ?? 0, 0),
    });
  },

  // No switch, like changing the board of a video: taking one off has to stay possible.
  climbVideoBoards: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<ClimbVideoBoardChoices> => {
    const viewerId = viewerOf(ctx);
    if (viewerId === null) {
      return NO_BOARDS;
    }
    await applyRateLimit(ctx, 60, 'climb-video-boards');
    const { alsoBoardUuids, ...climb } = validateInput(FittingBoardsSchema, args);
    return listFittingBoards(climb, alsoBoardUuids, viewerId);
  },

  // One answer for every video this viewer can't watch, also one that never was.
  climbVideoPlayback: async (
    _: unknown,
    { id }: { id: string },
    ctx: ConnectionContext,
  ): Promise<ClimbVideoPlayback> => {
    if (!(await canWatch(ctx))) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    await applyRateLimit(ctx, 120, 'climb-video-playback');
    const [video] = await db
      .select()
      .from(videos)
      .where(and(eq(videos.id, validateInput(ClimbVideoIdSchema, id)), climbVideoWatchableCondition(viewerOf(ctx))));
    if (!video) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    const { hlsUrl, mp4Url, posterUrl, expiresAt } = signPlayback(video);
    return { hlsUrl, mp4Url, posterUrl, expiresAt };
  },
};
