import { and, eq, ne, sql } from 'drizzle-orm';
import { hostedBetaVideos as videos, userFollows } from '@boardsesh/db/schema';
import type { ClimbVideoFeedReason } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';

/** The board that somebody is looking for videos on, and who that is. Null when signed out. */
export type FeedScope = { boardName: string; layoutId: number; angle: number; viewerId: string | null };
export type RankedVideo = { id: string; reason: ClimbVideoFeedReason };

/**
 * One way to order the videos on a type of board, best first, each video once and at most
 * `MOST_RANKED`. How to add one is in docs/product/video-feed.md.
 *
 * It runs once, for the first page. Whatever it gives is checked again on every page, so a
 * mistake in here can waste places but never show a video that this climber may not watch.
 */
export type Ranker = { name: string; rank: (scope: FeedScope) => Promise<RankedVideo[]> };

/** About two hours of video, which is more than the heaviest watchers open in half a year. */
export const MOST_RANKED = 200;

/** Newest first, as `hosted_beta_videos_feed_idx` has them. */
export const newestFirst = [sql`${videos.postedAt} DESC`, sql`${videos.id} DESC`];

/** Up on its climb, on any type of board. Who may watch it is up to `climbVideoWatchableCondition`. */
export const isPosted = sql`${videos.postedAt} IS NOT NULL AND ${videos.status} = 'READY' AND ${videos.hiddenAt} IS NULL`;

/** What that index holds. */
export const isPostedOn = (boardName: string) => and(eq(videos.boardName, boardName), isPosted);

/** Nobody needs their own videos in their feed. */
export const isByOthers = (viewerId: string | null) => (viewerId === null ? undefined : ne(videos.userId, viewerId));

/** The accounts they follow, for an `inArray` on the climber of a video. */
export const followedBy = (viewerId: string) =>
  db.select({ id: userFollows.followingId }).from(userFollows).where(eq(userFollows.followerId, viewerId));
