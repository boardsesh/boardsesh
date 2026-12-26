import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { votes } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import { db } from '../../db/client';
import { isAtPlace, placeKey, type SocialPlace } from '../../graphql/resolvers/shared/social-places';
import { lockAccounts } from '../lock-accounts';
import { lockLikeableVideo } from './likes';
import { holdLog, threadOf, type ThreadPlace } from './log-thread';

// One climber likes a log and its videos once, wherever they tap (docs/product/video-comments.md).

const LIKER_LOCK = 0x4c494b45;
const COUNTED_LOCK = 0x4c434e54;

/**
 * Whoever changes the likes at these places does so one at a time. The trigger behind
 * `vote_counts` counts what it can see, so two at the same moment would each miss the other.
 */
export async function holdLikeCounts(tx: DbTransaction, places: readonly SocialPlace[]) {
  // One order for everybody, or two could wait for each other.
  for (const key of places.map(placeKey).sort()) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${COUNTED_LOCK}, hashtext(${key}))`);
  }
}

const ownLikes = (tx: DbTransaction, thread: ThreadPlace[], userId: string) =>
  tx
    .select({ id: votes.id, entityType: votes.entityType, entityId: votes.entityId })
    .from(votes)
    .where(and(eq(votes.userId, userId), eq(votes.value, 1), isAtPlace(votes, thread)));

/**
 * Takes this climber's like back, wherever in the conversation it is, or writes one where
 * they tapped. True when it is a new one, which its climber may hear about.
 */
export async function toggleThreadLike(place: ThreadPlace, userId: string): Promise<boolean> {
  // Whether they can watch can be asked over the network, and the answer is kept. So once
  // before anything is held.
  await threadOf(place, userId);
  return db.transaction(async (tx) => {
    if (place.entityType === 'climb_video') {
      await lockLikeableVideo(tx, place.entityId, userId);
    } else {
      await lockAccounts(tx, [userId]);
      await holdLog(tx, place.entityId);
    }
    // Again, now that the place can't go. The log can have been closed to them since.
    const thread = await threadOf(place, userId, { database: tx });
    if (thread.length === 0) {
      throw new Error('Content not available');
    }
    const isLiked = (await ownLikes(tx, thread, userId)).length > 0;
    // Their other tap can come in between, at this place or at the other end. Then that one
    // counts, and it is the one that tells the climber.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${LIKER_LOCK}, hashtext(${userId}))`);
    // The whole conversation: a like can move from a video to the log (`moveLikes`).
    await holdLikeCounts(tx, thread);
    const likes = await ownLikes(tx, thread, userId);
    if (likes.length > 0) {
      if (isLiked) {
        await tx.delete(votes).where(
          inArray(
            votes.id,
            likes.map(({ id }) => id),
          ),
        );
      }
      return false;
    }
    if (isLiked) {
      return false;
    }
    const written = await tx
      .insert(votes)
      .values({ ...place, userId, value: 1 })
      // A downvote from before a log took only likes becomes the like.
      .onConflictDoUpdate({
        target: [votes.userId, votes.entityType, votes.entityId],
        set: { value: 1 },
        setWhere: ne(votes.value, 1),
      })
      .returning({ id: votes.id });
    return written.length > 0;
  });
}
