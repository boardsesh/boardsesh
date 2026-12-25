// The glyph a notification row leads with, beside the copy from
// notification-copy.ts. Pure: no React, no i18next.

import type { NotificationType } from '@boardsesh/shared-schema';
import type { IconName } from '../icon-map';
import { isReportAnswerType, reportAnswerIcon } from './report-answer-notice';
import { isVideoNoticeType, videoNoticeIcon } from './video-notice';

/** The leading glyph for a row, matching web's icon choice per type. */
export function notificationIconName(type: NotificationType): IconName {
  if (isVideoNoticeType(type)) {
    return videoNoticeIcon(type);
  }
  if (isReportAnswerType(type)) {
    return reportAnswerIcon(type);
  }
  switch (type) {
    case 'app_feedback_reply':
      return 'comment';
    case 'new_follower':
    case 'follow_request':
    case 'board_access_requested':
      return 'person.badge.plus';
    case 'board_access_approved':
      return 'boards';
    case 'comment_reply':
    case 'comment_on_tick':
    case 'comment_on_climb':
    case 'comment_on_climb_video':
    case 'comment_on_session':
    case 'comment_on_playlist':
    case 'comment_on_board':
    case 'comment_on_gym':
      return 'comment';
    case 'vote_on_tick':
    case 'vote_on_comment':
      return 'hand.thumbsup';
    case 'vote_on_climb_video':
      // The heart they pressed.
      return 'favorite.fill';
    case 'proposal_created':
    case 'proposal_approved':
    case 'proposal_rejected':
    case 'proposal_vote':
    // Same glyph as the rest of the proposal family: the row is still a
    // proposal, and the icon function only sees the type, never the
    // `proposalType` that would justify a flag.
    case 'proposal_on_your_climb':
      return 'lightbulb';
    case 'new_climb':
    case 'new_climb_global':
    case 'new_climbs_synced':
      return 'add';
    case 'gym_claim_approved':
    case 'gym_claimed_with_your_board':
    case 'gym_claim_denied':
      return 'gym';
    case 'board_report_opened':
    case 'gym_report_opened':
      return 'flag';
    case 'board_report_resolved':
    case 'gym_report_resolved':
      return 'checkmark.circle.fill';
    case 'board_removed_from_gym':
    case 'board_edited_by_staff':
    case 'board_setup_changed_by_climber':
      return 'boards';
    case 'board_deleted_by_staff':
      return 'delete';
    case 'spray_wall_detection_completed':
      return 'success';
    default:
      return 'notification';
  }
}
