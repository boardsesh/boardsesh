import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { climbVideoEntityId, climbVideoWatchableCondition } from '@boardsesh/db/queries';
import {
  boardClimbs,
  commentReports,
  comments,
  hostedBetaVideos as videos,
  notifications,
  voteCounts,
  votes,
} from '@boardsesh/db/schema';
import { db } from '../../db/client';
import type { DbTransaction } from '../../db/after-commit';
import { lockAccounts } from '../lock-accounts';
import { noticeClimbColumns, setNoticeClimb, type NoticeClimbFields } from '../notice-climbs';
import { openableClimbCondition } from './admission';
import { areCommentsOpenFor } from './switches';

// Likes on a video (docs/operations/hosted-beta.md, "Likes on a video"). They are votes on the
// social entity `climb_video`, whose id is the video's id. The vote itself is written
// where all of them are, in graphql/resolvers/social/votes.ts.

/**
 * Finds the video only while this climber may like it or comment on it. That is who may
 * watch it, and then also not its own climber once it is hidden or taken down.
 */
export function likeableVideoQuery(database: Pick<typeof db, 'select'>, videoId: string, userId: string | null) {
  return database
    .select({ id: videos.id })
    .from(videos)
    .where(
      and(
        eq(videos.id, climbVideoEntityId(sql`${videoId}`)),
        isNull(videos.hiddenAt),
        climbVideoWatchableCondition(userId),
      ),
    )
    .limit(1);
}

/**
 * Holds a video that this climber may like until the vote or the comment is written.
 * Without it one could land after `forgetVideo` deleted the others, and stay for ever.
 */
export async function lockLikeableVideo(tx: DbTransaction, videoId: string, userId: string) {
  // The account before the video, like every other write here. See `lockAccounts`.
  await lockAccounts(tx, [userId]);
  const [video] = await likeableVideoQuery(tx, videoId, userId).for('share');
  if (!video) {
    throw new Error('Content not available');
  }
}

/** For a joined select on `hosted_beta_videos`: a plain one drops the table's name. */
export const videoLikeFields = (viewerId: string | null) => ({
  // Everyone who liked it, like the count on a log: also who this viewer blocked.
  likeCount: sql<number>`COALESCE((SELECT video_likes.upvotes FROM ${voteCounts} video_likes
    WHERE video_likes.entity_type = 'climb_video' AND video_likes.entity_id = ${videos.id}::text), 0)`.mapWith(Number),
  viewerLiked: viewerId
    ? sql<boolean>`EXISTS (SELECT 1 FROM ${votes} own_like WHERE own_like.user_id = ${viewerId}
        AND own_like.entity_type = 'climb_video' AND own_like.entity_id = ${videos.id}::text AND own_like.value = 1)`
    : sql<boolean>`false`,
});

type SocialNotice = NoticeClimbFields & {
  uuid: string;
  type: string;
  entityType?: string | null;
  entityId?: string | null;
  commentBody?: string | null;
  commentUuid?: string | null;
  parentCommentUuid?: string | null;
};

/**
 * Adds the climb to the notices about a like or a comment on a video among these
 * notifications or groups, and which comment it is. The apps that are out open the climb
 * for a like, and the sheet they have for any comments for a reply. The words go while
 * comments are switched off for the receiver.
 */
export async function enrichVideoSocialNotices(targets: SocialNotice[], recipientId: string) {
  const isAboutComment = ({ type, entityType }: SocialNotice) =>
    type === 'comment_on_climb_video' || (type === 'comment_reply' && entityType === 'climb_video');
  const holders = targets.flatMap((holder) =>
    (holder.type === 'vote_on_climb_video' || isAboutComment(holder)) && holder.entityId
      ? [{ holder, videoId: holder.entityId }]
      : [],
  );
  if (holders.length === 0) {
    return;
  }
  await addComments(targets.filter(isAboutComment), recipientId);
  const rows = await db
    .select({ id: videos.id, climbUuid: videos.climbUuid, boardName: videos.boardName, climb: noticeClimbColumns })
    .from(videos)
    .leftJoin(
      boardClimbs,
      and(
        eq(boardClimbs.uuid, videos.climbUuid),
        eq(boardClimbs.boardType, videos.boardName),
        openableClimbCondition(recipientId),
      ),
    )
    .where(
      inArray(
        videos.id,
        holders.map(({ videoId }) => videoId),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const { holder, videoId } of holders) {
    const row = byId.get(videoId);
    if (row) {
      setNoticeClimb(holder, row.boardName, row.climbUuid, row.climb);
    }
  }
}

async function addComments(notices: SocialNotice[], recipientId: string) {
  if (notices.length === 0) {
    return;
  }
  const parent = alias(comments, 'answered_comment');
  const rows = await db
    .select({ noticeUuid: notifications.uuid, commentUuid: comments.uuid, parentCommentUuid: parent.uuid })
    .from(notifications)
    .innerJoin(comments, eq(comments.id, notifications.commentId))
    .leftJoin(parent, eq(parent.id, comments.parentCommentId))
    .where(
      inArray(
        notifications.uuid,
        notices.map(({ uuid }) => uuid),
      ),
    );
  const byNotice = new Map(rows.map((row) => [row.noticeUuid, row]));
  const mayRead = await areCommentsOpenFor(recipientId);
  for (const notice of notices) {
    const found = byNotice.get(notice.uuid);
    notice.commentUuid = found?.commentUuid;
    notice.parentCommentUuid = found?.parentCommentUuid;
    if (!mayRead) {
      notice.commentBody = undefined;
    }
  }
}

/**
 * Deletes what climbers attached to a video: its likes, its comments with their likes,
 * the reports about those comments, and the notices about all of it. Nothing in the database points from them to the video,
 * so run it where the row of a video is deleted, before that.
 *
 * The notices about a report stay. They have no entity type, and outlive the video.
 */
export async function deleteVideoSocialRows(tx: DbTransaction, videoId: string) {
  // Before the notices, and always in this order, as whoever deletes one comment does.
  const thread = await tx
    .select({ id: comments.id, uuid: comments.uuid })
    .from(comments)
    .where(and(eq(comments.entityType, 'climb_video'), eq(comments.entityId, videoId)))
    .orderBy(comments.id)
    .for('update');
  const commentIds = thread.map(({ id }) => id);
  const commentUuids = thread.map(({ uuid }) => uuid);
  const isAboutIt = (table: typeof votes | typeof voteCounts | typeof notifications) =>
    or(
      and(eq(table.entityType, 'climb_video'), eq(table.entityId, videoId)),
      and(eq(table.entityType, 'comment'), inArray(table.entityId, commentUuids)),
    );
  // `comment_id` is emptied when its comment goes, so the notices go before the comments.
  await tx.delete(notifications).where(or(isAboutIt(notifications), inArray(notifications.commentId, commentIds)));
  // The counts after the votes, because deleting a vote writes its count.
  await tx.delete(votes).where(isAboutIt(votes));
  await tx.delete(voteCounts).where(isAboutIt(voteCounts));
  await tx.delete(comments).where(inArray(comments.id, commentIds));
  // Also about comments that went before. The words are kept with the report.
  await tx
    .delete(commentReports)
    .where(and(eq(commentReports.entityType, 'climb_video'), eq(commentReports.entityId, videoId)));
}
