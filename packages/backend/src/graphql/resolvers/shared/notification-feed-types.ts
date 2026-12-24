import { and, eq, inArray, or, type SQLWrapper } from 'drizzle-orm';
import { notBlockedCondition } from '@boardsesh/db/queries';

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
