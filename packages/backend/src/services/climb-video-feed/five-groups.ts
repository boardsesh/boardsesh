import { and, asc, between, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { climbVideoWatchableCondition, withSerialPlan } from '@boardsesh/db/queries';
import {
  boardClimbAliases as aliases,
  boardClimbs,
  boardClimbStats,
  boardseshTicks as ticks,
  climbVideoWatches as watches,
  climbVideoWatchSettings as watchSettings,
  hostedBetaVideos as videos,
  userFollows,
} from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { resolveGradeBand } from '../../graphql/resolvers/playlists/helpers/recommendation-refs';
import { consensusDifficultyExpr } from '../../graphql/resolvers/shared/sql-expressions';
import { isByOthers, isPostedOn, MOST_RANKED, newestFirst, type FeedScope, type Ranker } from './ranker';

/** Only this many of the newest are looked at, so the work ends somewhere on a busy board. */
const NEWEST = 1000;
const ANGLES_AROUND = 5;
const never = sql<boolean>`false`;
const groups = ['TRIED', 'FOLLOWED', 'YOUR_LEVEL', 'YOUR_LAYOUT', 'YOUR_BOARD_TYPE'] as const;

type Newest = { id: SQL; climberId: SQL; climbUuid: SQL };

/** What only somebody with an account has. Each list is read once, not for every video. */
function aboutViewer(viewerId: string | null, boardName: string, { id, climberId, climbUuid }: Newest) {
  if (viewerId === null) {
    return { isTried: never, isFollowed: never, isWatched: never };
  }
  // A log can still have the uuid that its climb had before two of them became one.
  const loggedClimb = sql`COALESCE(${aliases.canonicalUuid}, ${ticks.climbUuid})`;
  const triedNotSent = db
    .select({ climbUuid: loggedClimb })
    .from(ticks)
    .leftJoin(aliases, and(eq(aliases.boardType, ticks.boardType), eq(aliases.aliasUuid, ticks.climbUuid)))
    .where(and(eq(ticks.userId, viewerId), eq(ticks.boardType, boardName)))
    .groupBy(loggedClimb)
    // At any angle: a climb they sent once is no project any more.
    .having(sql`bool_and(${ticks.status} = 'attempt')`);
  const followed = db
    .select({ id: userFollows.followingId })
    .from(userFollows)
    .where(eq(userFollows.followerId, viewerId));
  // Switching it off clears the rows too. This is for the ones that are left all the same.
  const watched = db
    .select({ id: watches.videoId })
    .from(watches)
    .leftJoin(watchSettings, eq(watchSettings.userId, watches.userId))
    .where(and(eq(watches.userId, viewerId), sql`${watchSettings.keepsHistory} IS NOT FALSE`));
  return {
    isTried: inArray(climbUuid, triedNotSent),
    isFollowed: inArray(climberId, followed),
    isWatched: inArray(id, watched),
  };
}

/**
 * The first order (docs/product/video-feed.md#the-order): what they haven't watched, then
 * five groups, and the newest first in each. A video is in the first group that fits.
 */
async function rank({ boardName, layoutId, angle, viewerId }: FeedScope) {
  return withSerialPlan(db, async (tx) => {
    const band = viewerId === null ? null : await resolveGradeBand(viewerId, tx);
    const newest = tx
      .select({
        id: videos.id,
        climberId: videos.userId,
        climbUuid: videos.climbUuid,
        angle: videos.angle,
        postedAt: videos.postedAt,
      })
      .from(videos)
      .where(and(isPostedOn(boardName), isByOthers(viewerId)))
      .orderBy(...newestFirst)
      .limit(NEWEST)
      .as('newest');
    const { isTried, isFollowed, isWatched } = aboutViewer(viewerId, boardName, {
      id: sql`${newest.id}`,
      climberId: sql`${newest.climberId}`,
      climbUuid: sql`${newest.climbUuid}`,
    });
    const isTheirLevel = band ? between(consensusDifficultyExpr, band.minDifficultyId, band.maxDifficultyId) : never;
    const sorted = tx
      .select({
        id: newest.id,
        postedAt: newest.postedAt,
        isWatched: sql<boolean>`${isWatched}`.as('is_watched'),
        place: sql<number>`CASE WHEN ${isTried} THEN 0 WHEN ${isFollowed} THEN 1 WHEN ${isTheirLevel} THEN 2
          WHEN ${boardClimbs.uuid} IS NOT NULL THEN 3 ELSE 4 END`.as('place'),
      })
      .from(newest)
      .leftJoin(
        boardClimbs,
        and(
          eq(boardClimbs.uuid, newest.climbUuid),
          eq(boardClimbs.boardType, boardName),
          eq(boardClimbs.layoutId, layoutId),
        ),
      )
      .leftJoin(
        boardClimbStats,
        and(
          eq(boardClimbStats.boardType, boardClimbs.boardType),
          eq(boardClimbStats.climbUuid, boardClimbs.uuid),
          eq(boardClimbStats.angle, newest.angle),
          between(newest.angle, angle - ANGLES_AROUND, angle + ANGLES_AROUND),
        ),
      )
      .orderBy(sql`is_watched`, sql`place`, sql`${newest.postedAt} DESC`, sql`${newest.id} DESC`)
      // The same number again keeps this apart from the check below, which costs more than
      // the sorting: Postgres then does it from the top and stops once there are enough.
      .limit(NEWEST)
      .as('sorted');
    const rows = await tx
      .select({ id: videos.id, place: sorted.place })
      .from(sorted)
      .innerJoin(videos, eq(videos.id, sorted.id))
      .where(climbVideoWatchableCondition(viewerId))
      .orderBy(asc(sorted.isWatched), asc(sorted.place), sql`${sorted.postedAt} DESC`, sql`${sorted.id} DESC`)
      .limit(MOST_RANKED);
    return rows.map(({ id, place }) => ({ id, reason: groups[place] }));
  });
}

export const fiveGroups: Ranker = { name: 'five-groups', rank };
