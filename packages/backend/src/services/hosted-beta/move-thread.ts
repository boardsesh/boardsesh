import { and, eq, exists, isNull, notExists, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  climbVideoLogCondition,
  climbVideoOnLogCondition,
  climbVideoWatchableCondition,
  publicBetaEnabled,
} from '@boardsesh/db/queries';
import {
  boardseshTicks as logs,
  commentReports,
  comments,
  hostedBetaVideos as videos,
  notifications,
  voteCounts,
  votes,
} from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import { db } from '../../db/client';
import { isAtPlace } from '../../graphql/resolvers/shared/social-places';
import { lockAccounts } from '../lock-accounts';
import { refreshClimbPages, type Climb } from './climb-pages';
import { isReadableLog, onLog, onVideo } from './log-thread';
import { holdLikeCounts } from './thread-likes';

// A climber who deletes a video keeps a shared conversation on its log
// (docs/product/video-comments.md, "One conversation with the log").

const MOST_TRIES = 5;

/** One like for each climber, as when they liked the log themselves. */
async function moveLikes(tx: DbTransaction, videoId: string, logUuid: string) {
  const place = onVideo(videoId);
  const log = onLog(logUuid);
  await holdLikeCounts(tx, [place, log]);
  const other = alias(votes, 'other_vote');
  // Sees one row per climber: a vote is unique on its place.
  const votedAt = (there: typeof place) =>
    tx
      .select({ id: other.id })
      .from(other)
      .where(and(eq(other.userId, votes.userId), eq(other.value, 1), isAtPlace(other, [there])));
  // A downvote from before a log took only likes gives way to the like.
  await tx.delete(votes).where(and(isAtPlace(votes, [log]), eq(votes.value, -1), exists(votedAt(place))));
  await tx
    .update(votes)
    .set(log)
    .where(and(isAtPlace(votes, [place]), eq(votes.value, 1), notExists(votedAt(log))));
  await tx.delete(votes).where(isAtPlace(votes, [place]));
  // The trigger counts where a vote is now, and not where it was.
  await tx.delete(voteCounts).where(isAtPlace(voteCounts, [place]));
}

async function moveComments(tx: DbTransaction, videoId: string, logUuid: string) {
  // One order for whoever holds more than one comment, see `deleteVideoSocialRows`.
  await tx
    .select({ id: comments.id })
    .from(comments)
    .where(isAtPlace(comments, [onVideo(videoId)]))
    .orderBy(comments.id)
    .for('update');
  await tx
    .update(comments)
    .set(onLog(logUuid))
    .where(isAtPlace(comments, [onVideo(videoId)]));
  await tx
    .update(commentReports)
    .set(onLog(logUuid))
    .where(isAtPlace(commentReports, [onVideo(videoId)]));
}

/** They keep their time and whether they were read, and open the log from now on. */
async function moveNotices(tx: DbTransaction, videoId: string, logUuid: string) {
  const isAbout = (type: 'vote_on_climb_video' | 'comment_on_climb_video' | 'comment_reply') =>
    and(eq(notifications.type, type), isAtPlace(notifications, [onVideo(videoId)]));
  const told = alias(notifications, 'told_before');
  const siblings = await tx
    .select({ id: videos.id })
    .from(videos)
    .innerJoin(logs, climbVideoOnLogCondition())
    .where(eq(videos.tickUuid, logUuid));
  const conversation = [onLog(logUuid), ...siblings.map(({ id }) => onVideo(id))];
  // A notice about a like on a log stays when the like goes, so only one about a like that is
  // there moves, on the log or on another video. And one that they had about the log already is the only one.
  await tx.delete(notifications).where(
    and(
      isAbout('vote_on_climb_video'),
      or(
        notExists(
          tx
            .select({ id: votes.id })
            .from(votes)
            .where(and(eq(votes.userId, notifications.actorId), eq(votes.value, 1), isAtPlace(votes, conversation))),
        ),
        exists(
          tx
            .select({ id: told.id })
            .from(told)
            .where(
              and(
                eq(told.type, 'vote_on_tick'),
                eq(told.entityId, logUuid),
                eq(told.actorId, notifications.actorId),
                eq(told.recipientId, notifications.recipientId),
              ),
            ),
        ),
      ),
    ),
  );
  const at = onLog(logUuid);
  await tx
    .update(notifications)
    .set({ ...at, type: 'vote_on_tick' })
    .where(isAbout('vote_on_climb_video'));
  await tx
    .update(notifications)
    .set({ ...at, type: 'comment_on_tick' })
    .where(isAbout('comment_on_climb_video'));
  await tx.update(notifications).set(at).where(isAbout('comment_reply'));
}

const ownVideo = (id: string, userId: string) => and(eq(videos.id, id), eq(videos.userId, userId));

/**
 * One try: true when it is done or there is no such video, and false when the video came
 * to another log in between.
 */
function tryToDetach(id: string, userId: string): Promise<{ isDone: boolean; wasTheirs: boolean; climb?: Climb }> {
  return db.transaction(async (tx) => {
    const [seen] = await tx
      .select({ tickUuid: videos.tickUuid, boardName: videos.boardName, climbUuid: videos.climbUuid })
      .from(videos)
      .where(ownVideo(id, userId));
    if (!seen) {
      return { isDone: true, wasTheirs: false };
    }
    const place = [onVideo(id)];
    const people = await Promise.all([
      tx.select({ userId: votes.userId }).from(votes).where(isAtPlace(votes, place)),
      tx.selectDistinct({ userId: comments.userId }).from(comments).where(isAtPlace(comments, place)),
    ]);
    // Account, log, video, comments, notices: the order that everybody takes them in.
    await lockAccounts(tx, [userId, ...people.flat().map((person) => person.userId)]);
    if (seen.tickUuid !== null) {
      await tx.select({ id: logs.id }).from(logs).where(eq(logs.uuid, seen.tickUuid)).for('key share');
    }
    const [video] = await tx
      .select({ tickUuid: videos.tickUuid })
      .from(videos)
      .where(ownVideo(id, userId))
      .for('update');
    if (!video) {
      return { isDone: true, wasTheirs: false };
    }
    if (video.tickUuid !== seen.tickUuid) {
      return { isDone: false, wasTheirs: true };
    }
    // A public video and a private log can have separate conversations. Only
    // transfer when both are public and attribution is safe. Otherwise the
    // video's own comments, likes and notices leave with it in forgetVideo.
    const bothPublic = publicBetaEnabled() ? and(isReadableLog(null), climbVideoWatchableCondition(null)) : undefined;
    const [log] = await tx
      .select({ uuid: logs.uuid })
      .from(videos)
      .innerJoin(logs, climbVideoLogCondition(null))
      .where(and(eq(videos.id, id), isNull(videos.hiddenAt), bothPublic));
    if (log) {
      await moveLikes(tx, id, log.uuid);
      await moveComments(tx, id, log.uuid);
      await moveNotices(tx, id, log.uuid);
    }
    await tx.update(videos).set({ userId: null }).where(eq(videos.id, id));
    return { isDone: true, wasTheirs: true, climb: seen };
  });
}

/**
 * Detaches a video for deletion, leaving a shared conversation on its log when safe.
 * False when this climber has no such video.
 */
export async function detachOwnVideo(id: string, userId: string): Promise<boolean> {
  for (let tries = 0; tries < MOST_TRIES; tries += 1) {
    const { isDone, wasTheirs, climb } = await tryToDetach(id, userId);
    if (isDone) {
      if (climb) {
        void refreshClimbPages([climb]);
      }
      return wasTheirs;
    }
  }
  throw new Error('The video changed too often to delete it');
}
