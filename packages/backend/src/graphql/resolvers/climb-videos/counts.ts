import { and, inArray, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoCount } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { isByOthers, newestFirst } from '../../../services/climb-video-feed/ranker';
import { climbNames } from '../../../services/hosted-beta/logs';
import { isWatchedBy } from '../../../services/hosted-beta/watches';
import { InputValidationError } from '../../../validation/schemas/primitives';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { canWatch, viewerOf } from './access';
import { ClimbVideoCountsSchema, type AskedClimb } from './input';
import { listVideos } from './list';

/** Whoever is signed out is counted by IP address, and at a gym many phones can share one. */
const ASKS_A_MINUTE = 120;
/** Enough for the row on Home and the list that opens from it. */
const VIDEOS_PER_CLIMB = 3;

/** With a code, so an app can tell a question that is wrong from a server in trouble. */
function readClimbs(args: unknown): AskedClimb[] {
  try {
    return validateInput(ClimbVideoCountsSchema, args).climbs;
  } catch (error) {
    if (error instanceof InputValidationError) {
      throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
    }
    throw error;
  }
}

/** One row for each climb that has a video for this viewer, by its place in the question. One query. */
async function countVideos(climbs: AskedClimb[], viewerId: string | null) {
  const rows = climbs.map(
    ({ boardName, climbUuid, since }, place) =>
      sql`(${place}::int, ${boardName}::text, ${climbUuid}::text, ${since}::timestamptz)`,
  );
  // A phone can still have the uuid that a climb had before two of them became one. One row
  // for each uuid of a climb, so the videos come from their index.
  const asked = sql`(SELECT climb.place, climb.board_name, climb.since,
      unnest(${climbNames(sql`climb.board_name`, sql`climb.climb_uuid`)}) AS climb_uuid
    FROM (VALUES ${sql.join(rows, sql`, `)}) AS climb(place, board_name, climb_uuid, since)) asked`;
  const place = sql<number>`asked.place`;
  const isWatched = isWatchedBy(viewerId, videos.id);
  // False sorts first. Signed out or without a history nothing is watched, so then it is newest first.
  const unwatchedFirst = sql.join([isWatched, ...newestFirst], sql`, `);
  return db
    .select({
      place: place.mapWith(Number),
      count: sql`count(*)`.mapWith(Number),
      unwatchedCount: sql`count(*) FILTER (WHERE NOT ${isWatched})`.mapWith(Number),
      newSinceCount: sql`count(*) FILTER (WHERE asked.since IS NULL OR ${videos.postedAt} > asked.since)`.mapWith(
        Number,
      ),
      firstIds: sql<
        string[]
      >`(array_agg(${videos.id}::text ORDER BY ${unwatchedFirst}))[1:${sql.raw(String(VIDEOS_PER_CLIMB))}]`,
    })
    .from(asked)
    .innerJoin(videos, sql`${videos.boardName} = asked.board_name AND ${videos.climbUuid} = asked.climb_uuid`)
    .where(and(isByOthers(viewerId), climbVideoWatchableCondition(viewerId)))
    .groupBy(place);
}

/** How many videos by others there are on each of these climbs (docs/product/video-feed.md#new-videos-on-a-set-of-climbs). */
export async function climbVideoCounts(_: unknown, args: unknown, ctx: ConnectionContext): Promise<ClimbVideoCount[]> {
  await applyRateLimit(ctx, ASKS_A_MINUTE, 'climb-video-counts');
  const climbs = readClimbs(args);
  const viewerId = viewerOf(ctx);
  const found = climbs.length > 0 && (await canWatch(ctx)) ? await countVideos(climbs, viewerId) : [];
  const byPlace = new Map(found.map((counts) => [counts.place, counts]));
  // The same climb can be asked for twice, also by an older uuid.
  const ids = [...new Set(found.flatMap(({ firstIds }) => firstIds))];
  const listed = ids.length === 0 ? [] : await listVideos(viewerId, inArray(videos.id, ids), { limit: ids.length });
  const videoById = new Map(listed.map((video) => [video.id, video]));
  return climbs.map(({ boardName, climbUuid }, place) => {
    const { count = 0, unwatchedCount = 0, newSinceCount = 0, firstIds = [] } = byPlace.get(place) ?? {};
    const first = firstIds.flatMap((id) => videoById.get(id) ?? []);
    return { boardName, climbUuid, count, unwatchedCount, newSinceCount, newest: first[0] ?? null, videos: first };
  });
}
