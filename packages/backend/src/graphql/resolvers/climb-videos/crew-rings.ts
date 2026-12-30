import { and, desc, inArray, max, sql } from 'drizzle-orm';
import { climbVideoWatchableCondition, withSerialPlan } from '@boardsesh/db/queries';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideo, CrewVideoRing } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { followedBy, isByOthers, isPosted } from '../../../services/climb-video-feed/ranker';
import { isWatchedBy } from '../../../services/hosted-beta/watches';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { canWatch, viewerOf } from './access';
import { CrewVideoRingsSchema } from './input';
import { listVideos } from './list';

const REQUESTS_A_MINUTE = 120;
const WINDOW_DAYS = 14;
const VIDEOS_EACH = 5;

/** Who gets a ring, and which videos open from it. Only what this viewer may watch counts. */
function findRings(tx: Pick<typeof db, 'select'>, viewerId: string, first: number) {
  const followedRecently = tx
    .select({ id: videos.id })
    .from(videos)
    .where(
      and(
        inArray(videos.userId, followedBy(viewerId)),
        isPosted,
        isByOthers(viewerId),
        sql`${videos.postedAt} > now() - make_interval(days => ${WINDOW_DAYS})`,
      ),
    );
  const recent = tx
    .select({
      id: videos.id,
      climberId: videos.userId,
      postedAt: videos.postedAt,
      isWatched: sql<boolean>`${isWatchedBy(viewerId, videos.id)}`.as('is_watched'),
    })
    .from(videos)
    .where(
      and(
        // The offset keeps this apart from the check of who may watch, which costs far more.
        // Without it Postgres can run that check on the recent videos of everybody.
        inArray(videos.id, sql`(${followedRecently} OFFSET 0)`),
        climbVideoWatchableCondition(viewerId),
      ),
    )
    .as('recent');
  const latestPostedAt = max(recent.postedAt);
  const unwatchedCount = sql<number>`count(*) FILTER (WHERE NOT ${recent.isWatched})`.mapWith(Number);
  return (
    tx
      .select({
        climberId: recent.climberId,
        latestPostedAt,
        unwatchedCount,
        // Unwatched ones get the places first. With only the newest, an older one could keep
        // the ring on and never be among the videos that it opens.
        videoIds: sql<string[]>`(array_agg(${recent.id}::text
        ORDER BY ${recent.isWatched}, ${recent.postedAt} DESC, ${recent.id} DESC))[1:${sql.raw(String(VIDEOS_EACH))}]`,
      })
      .from(recent)
      .groupBy(recent.climberId)
      // The id keeps two climbers who posted in the same moment in one order.
      .orderBy(desc(sql`${unwatchedCount} > 0`), desc(latestPostedAt), recent.climberId)
      .limit(first)
  );
}

/** Climbers this viewer follows with new videos (docs/product/video-feed.md#crew-rings). */
export async function crewVideoRings(_: unknown, args: unknown, ctx: ConnectionContext): Promise<CrewVideoRing[]> {
  const viewerId = viewerOf(ctx);
  if (viewerId === null || !(await canWatch(ctx))) {
    return [];
  }
  await applyRateLimit(ctx, REQUESTS_A_MINUTE, 'crew-video-rings');
  const { first } = validateInput(CrewVideoRingsSchema, args);
  const rings = await withSerialPlan(db, (tx) => findRings(tx, viewerId, first));
  const ids = rings.flatMap(({ videoIds }) => videoIds);
  if (ids.length === 0) {
    return [];
  }
  const byClimber = new Map<string, ClimbVideo[]>();
  // Newest first, and with the rule of who may watch once more.
  for (const video of await listVideos(viewerId, inArray(videos.id, ids), { limit: ids.length })) {
    const theirs = byClimber.get(video.climber.id);
    if (theirs) {
      theirs.push(video);
    } else {
      byClimber.set(video.climber.id, [video]);
    }
  }
  return rings.flatMap(({ climberId, latestPostedAt, unwatchedCount, videoIds }) => {
    const theirs = climberId ? byClimber.get(climberId) : undefined;
    // The unwatched ones are at the front of `videoIds`.
    const unwatched = new Set(videoIds.slice(0, unwatchedCount));
    // None when the last of them went between the two queries.
    return theirs && latestPostedAt
      ? [
          {
            climber: theirs[0].climber,
            latestPostedAt: latestPostedAt.toISOString(),
            unwatchedCount,
            unwatchedVideoIds: theirs.flatMap(({ id }) => (unwatched.has(id) ? [id] : [])),
            videos: theirs,
          },
        ]
      : [];
  });
}
