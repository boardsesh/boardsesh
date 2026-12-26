import { and, eq, sql, type SQL } from 'drizzle-orm';
import { voteCounts, votes } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { commentPrivacyCondition } from '../../graphql/resolvers/shared/activity-privacy';
import { countCommentsAt, hasPlaceInThread } from '../../graphql/resolvers/shared/comment-counts';
import { isAtPlace, placeKey } from '../../graphql/resolvers/shared/social-places';
import { onLog, threadsForAdmins, threadsOf, type ThreadPlace } from './log-thread';

export type ThreadTotals = {
  /** Climbers who like it, each once. Also who this viewer blocked, like everywhere. */
  upvotes: number;
  /** From before a log took only likes. */
  downvotes: number;
  viewerLiked: boolean;
  /** Comments and replies that this viewer finds when they open it. */
  commentCount: number;
};

export const NO_TOTALS: ThreadTotals = { upvotes: 0, downvotes: 0, viewerLiked: false, commentCount: 0 };

type Wanted = {
  likes?: boolean;
  ownLike?: boolean;
  comments?: boolean;
  /** For a caller who knows a cheaper rule that lets the same comments through. */
  readable?: SQL;
};

/** Climbers who like the thread in more than one place count once, so these can't be added up. */
async function countLikers(threads: [string, ThreadPlace[]][]): Promise<Map<string, number>> {
  if (threads.length === 0) {
    return new Map();
  }
  const rows = threads.flatMap(([, places], index) =>
    places.map(({ entityType, entityId }) => sql`(${index}::int, ${entityType}::text, ${entityId}::text)`),
  );
  const found = await db
    .select({
      index: sql<number>`thread_place.thread_index`.mapWith(Number),
      likers: sql<number>`COUNT(DISTINCT ${votes.userId})`.mapWith(Number),
    })
    .from(sql`(VALUES ${sql.join(rows, sql`, `)}) AS thread_place(thread_index, entity_type, entity_id)`)
    .innerJoin(
      votes,
      and(
        sql`${votes.entityType} = thread_place.entity_type::social_entity_type`,
        sql`${votes.entityId} = thread_place.entity_id`,
        eq(votes.value, 1),
      ),
    )
    .groupBy(sql`thread_place.thread_index`);
  return new Map(found.map(({ index, likers }) => [threads[index][0], likers]));
}

/**
 * The likes and comments of these conversations (`threadsOf`), by the key of the place that
 * was asked for. At most four queries however many there are, one of them only when a log
 * with a video is among them.
 */
export async function totalsOf(
  threads: ReadonlyMap<string, ThreadPlace[]>,
  viewerId: string | null,
  { likes = true, ownLike = true, comments = true, readable = commentPrivacyCondition(viewerId) }: Wanted = {},
): Promise<Map<string, ThreadTotals>> {
  const asked = [...threads];
  const places = [...new Map(asked.flatMap(([, thread]) => thread.map((place) => [placeKey(place), place]))).values()];
  if (places.length === 0) {
    return new Map();
  }
  const [counted, likers, own, written] = await Promise.all([
    likes ? db.select().from(voteCounts).where(isAtPlace(voteCounts, places)) : [],
    likes ? countLikers(asked.filter(([, thread]) => thread.length > 1)) : new Map<string, number>(),
    ownLike && viewerId
      ? db
          .select({ entityType: votes.entityType, entityId: votes.entityId })
          .from(votes)
          .where(and(eq(votes.userId, viewerId), eq(votes.value, 1), isAtPlace(votes, places)))
      : [],
    comments ? countCommentsAt(places, and(readable, hasPlaceInThread())!) : new Map<string, number>(),
  ]);
  const votesAt = new Map(counted.map((row) => [placeKey(row), row]));
  const likedAt = new Set(own.map(placeKey));
  return new Map(
    asked.map(([key, thread]) => {
      const keys = thread.map(placeKey);
      const sum = (numberAt: (place: string) => number | undefined) =>
        keys.reduce((total, place) => total + (numberAt(place) ?? 0), 0);
      return [
        key,
        {
          upvotes: thread.length > 1 ? (likers.get(key) ?? 0) : sum((place) => votesAt.get(place)?.upvotes),
          downvotes: sum((place) => votesAt.get(place)?.downvotes),
          viewerLiked: keys.some((place) => likedAt.has(place)),
          commentCount: sum((place) => written.get(place)),
        },
      ];
    }),
  );
}

/**
 * For the admins' queue: the likes and comments of the conversation each video is in, also
 * while it is hidden, and every comment that isn't deleted, whoever may read it.
 */
export const totalsForAdmins = async (videoIds: readonly string[], adminId: string | null) =>
  totalsOf(await threadsForAdmins(videoIds), adminId, { readable: sql`true` });

/**
 * The likes and comments of a list of logs that the caller read with their own rule, with
 * those of the videos on them that this viewer can watch. By the log's uuid.
 */
export async function logTotals(
  tickUuids: readonly string[],
  viewerId: string | null,
  wanted?: Wanted,
): Promise<Map<string, ThreadTotals>> {
  const logs = tickUuids.map(onLog);
  const totals = await totalsOf(await threadsOf(logs, viewerId, { logsAreReadable: true }), viewerId, wanted);
  return new Map(
    logs.flatMap((log) => {
      const found = totals.get(placeKey(log));
      return found ? [[log.entityId, found] as const] : [];
    }),
  );
}
