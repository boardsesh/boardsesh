import { and, eq, exists, inArray, isNull, ne, or, sql, type SQLWrapper } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import { notBlockedCondition } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';

// Predicate construction must not depend on a database connection or its mocks.
const queryBuilder = new QueryBuilder();

/**
 * Notification types the feed's default visibility rule (the last branch of
 * `notificationPrivacyCondition`) never matches. The first four have their
 * own rule above it. `logbook_import_arrived` and `year_recap_ready` have none,
 * so they never show: their rows exist only for a push's deliveries
 * (services/logbook-import/arrival-sweep.ts, services/year-recap-push/sweep.ts).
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
 * Notifications that show to whoever they were sent to: there is no item with an audience to ask.
 * Only a new follower names somebody, and goes once either of the two blocks the other.
 */
export const alwaysShownCondition = (sent: { type: SQLWrapper; actorId: SQLWrapper }, viewerId: string) =>
  or(
    and(eq(sent.type, 'new_follower'), notBlockedCondition(sent.actorId, viewerId)),
    inArray(sent.type, [...CLIMB_VIDEO_NOTICE_TYPES, ...REPORT_ANSWER_NOTICE_TYPES]),
  );

type SentAboutEntity = { type: SQLWrapper; actorId: SQLWrapper; entityType: SQLWrapper; entityId: SQLWrapper };

/** The two notices about asking to climb on an Invite-only board (docs/product/privacy.md). */
export function boardAccessNoticeCondition(sent: SentAboutEntity, viewerId: string) {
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
 * or not, and nobody writes a second one.
 */
export function likeStandsCondition(sent: SentAboutEntity) {
  const like = alias(schema.votes, 'privacy_notification_like');
  return or(
    ne(sent.type, 'vote_on_climb_video'),
    exists(
      queryBuilder
        .select({ id: like.id })
        .from(like)
        .where(
          and(
            eq(like.userId, sent.actorId),
            eq(like.entityType, 'climb_video'),
            eq(like.entityId, sent.entityId),
            eq(like.value, 1),
          ),
        ),
    ),
  );
}
