import { and, desc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { GraphQLResolveInfo } from 'graphql';
import { climbVideoLogCondition, climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { boardseshTicks, hostedBetaVideos as videos } from '@boardsesh/db/schema';
import type { ClimbVideo } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { isWatchingOpenFor } from '../../../services/hosted-beta/switches';
import { listVideos } from '../climb-videos/list';
import { tickPrivacyCondition } from '../shared/activity-privacy';
import { dailyCardTickSql } from '../shared/daily-card-visibility';
import { isFieldSelected, selectedFieldNamesAt } from '../shared/selected-fields';
import { tickScopeFilter, type DailyHighlightKey, type SessionFeedFilterOptions } from './session-feed-scope';

/** How many videos a card carries. `videoCount` says how many there are. */
const CARD_VIDEO_LIMIT = 3;

/** One of the newest videos of one climber on a card, and how many they have on it. */
export type CardVideo = { cardId: string; climberId: string | null; videoId: string; climberTotal: number };
export type CardVideos = { videos: ClimbVideo[]; videoCount: number };
export const NO_CARD_VIDEOS: Map<string, CardVideo[]> = new Map();

/** Whether the client selected the videos on the cards at this path. One that didn't costs no video query. */
export function asksForCardVideos(info: GraphQLResolveInfo | undefined, cardPath: readonly string[]): boolean {
  const asked = selectedFieldNamesAt(info, cardPath);
  return isFieldSelected(asked, 'videos') || isFieldSelected(asked, 'videoCount');
}

/**
 * The newest videos on the logs of these cards that this viewer may watch, newest first and
 * by card. They come per climber, because the caller still leaves out whoever the card
 * doesn't name, and the count has to follow. One query for the page.
 *
 * Read the primary so a restricted log disappears from the card immediately,
 * even if its video is public on the climb.
 */
export async function findCardVideos(
  sessionIds: string[],
  dailyKeys: DailyHighlightKey[],
  { cardTick, boardIdFilter, userIdFilter, snapshotAt }: SessionFeedFilterOptions,
  viewerId: string | null,
): Promise<Map<string, CardVideo[]>> {
  if ((sessionIds.length === 0 && dailyKeys.length === 0) || !(await isWatchingOpenFor(viewerId))) {
    return NO_CARD_VIDEOS;
  }
  const logs = alias(boardseshTicks, 't');
  const isInSession = and(
    inArray(logs.sessionId, sessionIds),
    userIdFilter === null ? undefined : eq(logs.userId, userIdFilter),
  );
  // A range and not `climbed_at::date`, for the index on the climber and the time.
  const isOnDay = or(
    ...dailyKeys.map(({ userId, day }) =>
      and(
        eq(logs.userId, userId),
        sql`${logs.climbedAt} >= ${day}::date AND ${logs.climbedAt} < ${day}::date + 1`,
        dailyCardTickSql('t', viewerId),
      ),
    ),
  );
  // The id of a daily card, as the feed query makes it. No log is on both kinds of card:
  // a daily card leaves out what is in a session that the viewer can open.
  const cardId = sql<string>`CASE WHEN ${inArray(logs.sessionId, sessionIds)} THEN ${logs.sessionId}
    ELSE 'daily:' || ${logs.userId} || ':' || ${logs.climbedAt}::date::text END`;
  const found = db
    .select({
      cardId: cardId.as('card_id'),
      climberId: sql<string | null>`${videos.userId}`.as('climber_id'),
      videoId: sql<string>`${videos.id}`.as('video_id'),
      postedAt: sql`${videos.postedAt}`.as('posted_at'),
    })
    .from(videos)
    .innerJoin(logs, climbVideoLogCondition(viewerId, logs))
    .where(
      and(
        or(isInSession, isOnDay),
        cardTick,
        sql`(true ${tickScopeFilter(boardIdFilter, snapshotAt)})`,
        tickPrivacyCondition(viewerId, logs),
        climbVideoWatchableCondition(viewerId),
      ),
    )
    .as('found');
  const ofClimber = sql`PARTITION BY ${found.cardId}, ${found.climberId}`;
  const ranked = db
    .select({
      cardId: found.cardId,
      climberId: found.climberId,
      videoId: found.videoId,
      postedAt: found.postedAt,
      place: sql<number>`row_number() OVER (${ofClimber} ORDER BY ${found.postedAt} DESC, ${found.videoId} DESC)`
        .mapWith(Number)
        .as('place'),
      climberTotal: sql<number>`count(*) OVER (${ofClimber})`.mapWith(Number).as('climber_total'),
    })
    .from(found)
    .as('ranked');
  const newest = await db
    .select({
      cardId: ranked.cardId,
      climberId: ranked.climberId,
      videoId: ranked.videoId,
      climberTotal: ranked.climberTotal,
    })
    .from(ranked)
    .where(lte(ranked.place, CARD_VIDEO_LIMIT))
    .orderBy(desc(ranked.postedAt), desc(ranked.videoId));

  const byCard = new Map<string, CardVideo[]>();
  for (const video of newest) {
    byCard.set(video.cardId, [...(byCard.get(video.cardId) ?? []), video]);
  }
  return byCard;
}

/**
 * What each card says about its videos. Pass only those of climbers the card may name: a
 * video says who climbed it.
 */
export async function describeCardVideos(
  cards: Map<string, CardVideo[]>,
  viewerId: string | null,
): Promise<Map<string, CardVideos>> {
  const shown = [...cards.values()].flatMap((onCard) =>
    onCard.slice(0, CARD_VIDEO_LIMIT).map(({ videoId }) => videoId),
  );
  if (shown.length === 0) {
    return new Map();
  }
  const described = await listVideos(viewerId, inArray(videos.id, shown), { limit: shown.length });
  const videoById = new Map(described.map((video) => [video.id, video]));
  return new Map(
    [...cards].map(([cardId, onCard]) => [
      cardId,
      {
        videos: onCard.slice(0, CARD_VIDEO_LIMIT).flatMap(({ videoId }) => videoById.get(videoId) ?? []),
        videoCount: [...new Map(onCard.map((video) => [video.climberId, video.climberTotal])).values()].reduce(
          (sum, climberTotal) => sum + climberTotal,
          0,
        ),
      },
    ]),
  );
}
