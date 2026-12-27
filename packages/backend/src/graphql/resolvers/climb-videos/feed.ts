import { and, inArray } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoFeed } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { isFeedOpen } from '../../../services/climb-video-feed/bar';
import { isByOthers, isPostedOn, type FeedScope, type RankedVideo } from '../../../services/climb-video-feed/ranker';
import { pickRanker } from '../../../services/climb-video-feed/rankers';
import { isWatchingOn } from '../../../services/hosted-beta/switches';
import { decodeFeedCursor, encodeFeedCursor } from '../../../utils/climb-video-feed-cursor';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { viewerOf } from './access';
import { ClimbVideoFeedSchema } from './input';
import { listVideos } from './list';

/** Whoever is signed out is counted by IP address, and at a gym many phones can share one. */
const PAGES_A_MINUTE = 120;
const CLOSED: ClimbVideoFeed = { items: [], endCursor: null, hasMore: false, openForHome: false };

function listFrom(cursor: string, scope: FeedScope): RankedVideo[] {
  const rest = decodeFeedCursor(scope, cursor);
  if (!rest) {
    throw new GraphQLError('Invalid cursor', { extensions: { code: 'BAD_USER_INPUT' } });
  }
  return rest;
}

/**
 * What of this list may be in this viewer's feed right now, in the same order. The one gate
 * to the feed: whatever a ranker or a phone gives comes through here, on every page. The
 * cursor for the next page too, because anybody can read the ids in it.
 */
async function onlyWatchable(ranked: RankedVideo[], { boardName, viewerId }: FeedScope): Promise<RankedVideo[]> {
  const ids = ranked.map(({ id }) => id);
  const found = await db
    .select({ id: videos.id })
    .from(videos)
    .where(
      and(inArray(videos.id, ids), isPostedOn(boardName), isByOthers(viewerId), climbVideoWatchableCondition(viewerId)),
    );
  const watchable = new Set(found.map(({ id }) => id));
  return ranked.filter(({ id }) => watchable.has(id));
}

/** Videos on many climbs of one type of board (docs/product/video-feed.md). */
export async function climbVideoFeed(_: unknown, args: unknown, ctx: ConnectionContext): Promise<ClimbVideoFeed> {
  if (!isWatchingOn()) {
    return CLOSED;
  }
  await applyRateLimit(ctx, PAGES_A_MINUTE, 'climb-video-feed');
  const viewerId = viewerOf(ctx);
  const { first, after, ...board } = validateInput(ClimbVideoFeedSchema, args);
  const scope: FeedScope = { ...board, viewerId };
  // Before the bar, so a bad cursor gets the same answer whether there is a feed or not.
  const rest = after === null ? null : listFrom(after, scope);
  if (!(await isFeedOpen(scope.boardName))) {
    return CLOSED;
  }
  const ranked = rest ?? (await (await pickRanker(viewerId)).rank(scope));
  const left = await onlyWatchable(ranked, scope);
  const page = left.slice(0, first);
  const next = left.slice(first);
  const ids = page.map(({ id }) => id);
  const shown = new Map(
    (await listVideos(viewerId, inArray(videos.id, ids), { limit: first, withLinks: true })).map((video) => [
      video.id,
      video,
    ]),
  );
  return {
    items: page.flatMap(({ id, reason }) => {
      const video = shown.get(id);
      return video ? [{ video, reason }] : [];
    }),
    endCursor: next.length > 0 ? encodeFeedCursor(scope, next) : null,
    hasMore: next.length > 0,
    openForHome: true,
  };
}
