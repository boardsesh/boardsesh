import { and, eq, exists, inArray, isNotNull, isNull, ne, or, sql, type SQLWrapper } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import {
  climbVideoEntityId,
  climbVideoOfferedCondition,
  climbVideoOnLogCondition,
  notBlockedCondition,
} from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';

// Predicate construction must not depend on a database connection or its mocks.
const queryBuilder = new QueryBuilder();

/**
 * About a video that somebody filmed of a friend. They name the other of the two, and their
 * only entity is the id of the video. See `climbVideoFriendNoticeCondition`.
 */
export const CLIMB_VIDEO_FRIEND_NOTICE_TYPES = [
  'climb_video_for_you',
  'climb_video_approved',
  'climb_video_not_approved',
] as const;

/**
 * Notification types the feed's default visibility rule (the last branch of
 * `notificationPrivacyCondition`) never matches. The first four and those about
 * a friend's video have their own rule above it. Logbook arrival, yearly recap and referral milestones
 * have none. Their rows exist only for a push's deliveries.
 * Their missing entity type already fails the default rule; listing them here
 * keeps them out if that rule changes, and out of the unread count.
 */
export const NOTIFICATION_TYPES_OUTSIDE_DEFAULT_RULE = [
  'follow_request',
  'app_feedback_reply',
  'board_access_requested',
  'board_access_approved',
  'logbook_import_arrived',
  'year_recap_ready',
  'referral_milestone',
  ...CLIMB_VIDEO_FRIEND_NOTICE_TYPES,
] as const;

/**
 * What climbers hear about reports on a video (services/hosted-beta/notices.ts).
 * They name nobody, and their only entity is the id of the video.
 */
export const CLIMB_VIDEO_NOTICE_TYPES = [
  'climb_video_hidden',
  'climb_video_taken_down',
  'climb_video_stays_down',
  'climb_video_restored',
  'climb_video_report_resolved',
] as const;

/**
 * What climbers hear about reports on a climber or a beta link. They name nobody,
 * and have no entity type: what they are about can be gone or hidden by now.
 */
export const REPORT_ANSWER_NOTICE_TYPES = [
  'climber_report_answered',
  'beta_link_taken_off',
  'beta_link_report_taken_off',
  'beta_link_report_left_on',
] as const;

/**
 * The types that hang off a comment thread. Clients open the thread for these rather
 * than a climb, so they need `threadEntityType`/`threadEntityId`.
 */
export const THREAD_NOTICE_TYPES: readonly string[] = [
  'comment_reply',
  'comment_on_tick',
  'comment_on_climb',
  'comment_on_session',
  'comment_on_playlist',
  'comment_on_board',
  'comment_on_gym',
  'comment_on_climb_video',
  'vote_on_tick',
  'vote_on_comment',
];

/**
 * Notifications that show to whoever they were sent to: there is no item with an audience to ask.
 * Only a new follower names somebody, and goes once either of the two blocks the other.
 */
export const alwaysShownCondition = (sent: { type: SQLWrapper; actorId: SQLWrapper }, viewerId: string) =>
  or(
    and(eq(sent.type, 'new_follower'), notBlockedCondition(sent.actorId, viewerId)),
    inArray(sent.type, [...CLIMB_VIDEO_NOTICE_TYPES, ...REPORT_ANSWER_NOTICE_TYPES]),
  );

type SentAboutEntity = { type: SQLWrapper; actorId: SQLWrapper; entityType: SQLWrapper; entityId: SQLWrapper };

/**
 * The request to the friend shows only while the video waits for their yes and they may watch
 * it. So it goes once they answered, whoever filmed it cancelled, or one blocks the other.
 * What came of it shows to whoever filmed it, for as long as neither blocks the other.
 */
function climbVideoFriendNoticeCondition(sent: SentAboutEntity, viewerId: string) {
  const video = schema.hostedBetaVideos;
  return or(
    and(
      eq(sent.type, 'climb_video_for_you'),
      exists(
        queryBuilder
          .select({ id: video.id })
          .from(video)
          .where(and(eq(video.id, climbVideoEntityId(sent.entityId)), climbVideoOfferedCondition(viewerId))),
      ),
    ),
    and(
      inArray(sent.type, ['climb_video_approved', 'climb_video_not_approved']),
      notBlockedCondition(sent.actorId, viewerId),
    ),
  );
}

/** Notices about something that one climber asks of another. */
export const requestNoticeCondition = (sent: SentAboutEntity, viewerId: string) =>
  or(boardAccessNoticeCondition(sent, viewerId), climbVideoFriendNoticeCondition(sent, viewerId));

/** The two notices about asking to climb on an Invite-only board (docs/product/privacy.md). */
function boardAccessNoticeCondition(sent: SentAboutEntity, viewerId: string) {
  const accessGrant = alias(schema.resourceGrants, 'privacy_notification_access_grant');
  const accessBoard = alias(schema.userBoards, 'privacy_notification_access_board');
  const liveBoard = (ownerId?: string) =>
    exists(
      queryBuilder
        .select({ id: accessBoard.id })
        .from(accessBoard)
        .where(
          and(
            eq(accessBoard.uuid, sent.entityId),
            isNull(accessBoard.deletedAt),
            isNull(accessBoard.mergedIntoBoardUuid),
            ownerId === undefined ? undefined : eq(accessBoard.ownerId, ownerId),
          ),
        ),
    );
  const boardGrant = (userId: SQLWrapper, status: 'pending' | 'approved') =>
    exists(
      queryBuilder
        .select({ userId: accessGrant.userId })
        .from(accessGrant)
        .where(
          and(
            eq(accessGrant.kind, 'board'),
            eq(accessGrant.resourceId, sent.entityId),
            eq(accessGrant.userId, userId),
            eq(accessGrant.status, status),
          ),
        ),
    );
  return or(
    // Asking to climb on a board names the climber to the board's owner,
    // whatever the climber's activity privacy, while the request still waits.
    and(
      eq(sent.type, 'board_access_requested'),
      sql`${sent.entityType}::text = 'board'`,
      boardGrant(sent.actorId, 'pending'),
      liveBoard(viewerId),
    ),
    // The owner's yes names them to the climber they let in, while that
    // climber is still a member of the board.
    and(
      eq(sent.type, 'board_access_approved'),
      sql`${sent.entityType}::text = 'board'`,
      boardGrant(sql`${viewerId}`, 'approved'),
      liveBoard(),
    ),
  );
}

/**
 * False for a notice about a like on a video that was taken back, or whose climber
 * deleted their account. The row stays, so liking again shows it again as it was, read
 * or not, and nobody writes a second one (`wasToldAboutLike`).
 *
 * The like can be anywhere on the log that the video is on, or on another video there:
 * that is one like, wherever they tapped. The notice is for the climber of all of them.
 */
function likeStandsCondition(sent: SentAboutEntity) {
  const like = alias(schema.votes, 'privacy_notification_like');
  const video = schema.hostedBetaVideos;
  const log = alias(schema.boardseshTicks, 'privacy_notification_liked_log');
  const sibling = alias(schema.hostedBetaVideos, 'privacy_notification_liked_sibling');
  const likesIt = (entityType: 'tick' | 'climb_video', entityId: SQLWrapper) =>
    and(eq(like.userId, sent.actorId), eq(like.entityType, entityType), eq(like.entityId, entityId), eq(like.value, 1));
  const isIt = eq(video.id, climbVideoEntityId(sent.entityId));
  return or(
    ne(sent.type, 'vote_on_climb_video'),
    exists(queryBuilder.select({ id: like.id }).from(like).where(likesIt('climb_video', sent.entityId))),
    exists(
      queryBuilder
        .select({ id: like.id })
        .from(video)
        .innerJoin(log, climbVideoOnLogCondition(log))
        .innerJoin(like, likesIt('tick', log.uuid))
        .where(isIt),
    ),
    exists(
      queryBuilder
        .select({ id: like.id })
        .from(video)
        .innerJoin(log, climbVideoOnLogCondition(log))
        .innerJoin(sibling, and(eq(sibling.tickUuid, log.uuid), eq(sibling.userId, log.userId)))
        .innerJoin(like, likesIt('climb_video', sql`${sibling.id}::text`))
        .where(isIt),
    ),
  );
}

/**
 * False for a notice about a comment on a video once there is no such comment to open:
 * it was removed, it answered one that is gone, or the video is hidden or taken down.
 * Any other notice passes.
 */
function videoCommentStandsCondition(sent: SentAboutEntity & { commentId: SQLWrapper }) {
  const comment = alias(schema.comments, 'privacy_notification_video_comment');
  const answered = alias(schema.comments, 'privacy_notification_answered_comment');
  const video = alias(schema.hostedBetaVideos, 'privacy_notification_commented_video');
  return or(
    and(
      ne(sent.type, 'comment_on_climb_video'),
      or(ne(sent.type, 'comment_reply'), sql`${sent.entityType}::text IS DISTINCT FROM 'climb_video'`),
    ),
    and(
      exists(
        queryBuilder
          .select({ id: comment.id })
          .from(comment)
          .leftJoin(answered, eq(answered.id, comment.parentCommentId))
          .where(
            and(
              eq(comment.id, sent.commentId),
              isNull(comment.deletedAt),
              or(isNull(comment.parentCommentId), isNotNull(answered.id)),
            ),
          ),
      ),
      exists(
        queryBuilder
          .select({ id: video.id })
          .from(video)
          .where(and(eq(video.id, climbVideoEntityId(sent.entityId)), isNull(video.hiddenAt))),
      ),
    ),
  );
}

/** What a like or a comment told of is still there. True for everything else. */
export const socialNoticeStandsCondition = (sent: SentAboutEntity & { commentId: SQLWrapper }) =>
  and(likeStandsCondition(sent), videoCommentStandsCondition(sent));
