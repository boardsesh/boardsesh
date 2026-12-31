import { and, eq, inArray, or } from 'drizzle-orm';
import { climbVideoOfferedCondition, climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type {
  ClimbVideo,
  ClimbVideoBoardChoices,
  ClimbVideoAccess,
  ClimbVideoPlayback,
  ClimbVideoPlaybackItem,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { signPlayback } from '../../../services/hosted-beta/playback-links';
import { acceptedRulesVersion, countsAsAccepted } from '../../../services/hosted-beta/rules';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { canWatch, isPostingOpen, isPostingStopped, refusal, viewerOf } from './access';
import { listFittingBoards, NO_BOARDS } from './boards';
import { climbVideoCounts } from './counts';
import { crewVideoRings } from './crew-rings';
import { climbVideoFeed } from './feed';
import { ClimbTargetSchema, ClimbVideoIdSchema, FittingBoardsSchema, PlaybackIdsSchema } from './input';
import { listVideos } from './list';

const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
/**
 * Both lists and a single video, together. Whoever is signed out is counted by IP address, and at a gym
 * many phones can share one. It keeps the database free. It does not stop anybody
 * from collecting public videos.
 */
const LISTS_A_MINUTE = 300;
/** For one video or for ten: either is one query, and the signing costs next to nothing. */
const PLAYBACKS_A_MINUTE = 120;

/**
 * Links to those of these videos that this viewer may watch, by the id of the video. Also to
 * one that waits for their yes. One query.
 */
async function linksTo(ids: string[], viewerId: string | null): Promise<Map<string, ClimbVideoPlayback>> {
  const watchable = await db
    .select()
    .from(videos)
    .where(
      and(inArray(videos.id, ids), or(climbVideoWatchableCondition(viewerId), climbVideoOfferedCondition(viewerId))),
    );
  return new Map(
    watchable.map((video) => {
      const { hlsUrl, mp4Url, posterUrl, expiresAt } = signPlayback(video);
      return [video.id, { hlsUrl, mp4Url, posterUrl, expiresAt }];
    }),
  );
}

export const climbVideoQueries = {
  climbVideoCounts,
  climbVideoFeed,
  crewVideoRings,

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
      // The apps ask for it. Comments go with watching.
      commentsOpen: isWatchable,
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
    return listVideos(viewerOf(ctx), onClimb, { limit: PAGE_SIZE, withLinks: true });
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
      withLinks: true,
      limit: Math.min(Math.max(limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE),
      offset: Math.max(offset ?? 0, 0),
    });
  },

  // Null for an id that is no video id too: a link can hold anything, and the answer is the same.
  // Also one that waits for this viewer's yes: that is how they see it before they answer.
  climbVideo: async (_: unknown, { id }: { id: string }, ctx: ConnectionContext): Promise<ClimbVideo | null> => {
    if (!(await canWatch(ctx))) {
      return null;
    }
    await applyRateLimit(ctx, LISTS_A_MINUTE, 'climb-video-list');
    const { success: isVideoId } = ClimbVideoIdSchema.safeParse(id);
    const [video] = isVideoId
      ? await listVideos(viewerOf(ctx), eq(videos.id, id), { limit: 1, withLinks: true, withOffered: true })
      : [];
    return video ?? null;
  },

  // No switch, like changing the board of a video: taking one off has to stay possible.
  climbVideoBoards: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<ClimbVideoBoardChoices> => {
    const viewerId = viewerOf(ctx);
    if (viewerId === null) {
      return NO_BOARDS;
    }
    await applyRateLimit(ctx, 60, 'climb-video-boards');
    const { alsoBoardUuids, tickUuid, ...climb } = validateInput(FittingBoardsSchema, args);
    return listFittingBoards(climb, { alsoBoardUuids, tickUuid }, viewerId);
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
    await applyRateLimit(ctx, PLAYBACKS_A_MINUTE, 'climb-video-playback');
    const videoId = validateInput(ClimbVideoIdSchema, id);
    const links = (await linksTo([videoId], viewerOf(ctx))).get(videoId);
    if (!links) {
      throw refusal('CLIMB_VIDEO_UNAVAILABLE');
    }
    return links;
  },

  // Leaves out whatever this viewer can't watch, and doesn't say which those were or why.
  climbVideoPlaybacks: async (
    _: unknown,
    { ids }: { ids: string[] },
    ctx: ConnectionContext,
  ): Promise<ClimbVideoPlaybackItem[]> => {
    if (!(await canWatch(ctx))) {
      return [];
    }
    await applyRateLimit(ctx, PLAYBACKS_A_MINUTE, 'climb-video-playback');
    const videoIds = validateInput(PlaybackIdsSchema, ids);
    const links = await linksTo(videoIds, viewerOf(ctx));
    return videoIds.flatMap((id) => {
      const playback = links.get(id);
      return playback ? [{ id, playback }] : [];
    });
  },
};
