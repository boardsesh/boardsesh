import { and, sql } from 'drizzle-orm';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { readThroughRedis } from '../../utils/redis-read-through';
import { isPostedOn, newestFirst } from './ranker';

const VIDEOS = 30;
const CLIMBERS = 8;
const LATELY = 5;
const LATELY_DAYS = 14;
/** Enough to say whether the bar is met, however many there are. */
const NEWEST = 500;
const KEEP_SECONDS = 5 * 60;

/**
 * Whether there is enough on this type of board to fill a feed. Counted over what anybody
 * may watch, signed out too, so the answer is the same for everyone and never gives away
 * a private account or wall. It leaves here as a yes or no, without the numbers.
 */
async function meetsBar(boardName: string): Promise<boolean> {
  const newest = db
    .select({ climberId: videos.userId, postedAt: videos.postedAt })
    .from(videos)
    .where(and(isPostedOn(boardName), climbVideoWatchableCondition(null)))
    .orderBy(...newestFirst)
    .limit(NEWEST)
    .as('newest');
  const [bar] = await db
    .select({
      isMet: sql<boolean>`count(*) >= ${VIDEOS} AND count(DISTINCT ${newest.climberId}) >= ${CLIMBERS}
        AND count(*) FILTER (WHERE ${newest.postedAt} > now() - make_interval(days => ${LATELY_DAYS})) >= ${LATELY}`,
    })
    .from(newest);
  return bar.isMet;
}

/** The answer is up to five minutes old. */
export const isFeedOpen = (boardName: string): Promise<boolean> =>
  readThroughRedis({
    key: 'climb-video-feed-bar:v1:' + boardName,
    ttlSeconds: KEEP_SECONDS,
    label: 'ClimbVideoFeedBar',
    load: () => meetsBar(boardName),
  });
