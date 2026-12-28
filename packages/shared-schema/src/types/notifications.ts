// Notification types

import type { SocialEntityType } from './comments';
import type { ProposalType } from './proposals';
import type { DirectoryNotice } from './directory-reports';
import type { ClimbVideoNotice } from './climb-video-reports';

export type NotificationType =
  | 'app_feedback_reply'
  | 'new_follower'
  | 'comment_reply'
  | 'comment_on_tick'
  | 'comment_on_climb'
  | 'vote_on_tick'
  | 'vote_on_comment'
  | 'new_climb'
  | 'new_climb_global'
  | 'proposal_approved'
  | 'proposal_rejected'
  | 'proposal_vote'
  | 'proposal_created'
  | 'new_climbs_synced'
  | 'gym_claim_approved'
  | 'proposal_on_your_climb'
  | 'spray_wall_detection_completed'
  | 'follow_request'
  | 'comment_on_session'
  | 'comment_on_playlist'
  | 'comment_on_board'
  | 'comment_on_gym'
  | 'board_report_opened'
  | 'board_report_resolved'
  | 'board_removed_from_gym'
  | 'board_deleted_by_staff'
  | 'board_edited_by_staff'
  | 'gym_report_opened'
  | 'gym_report_resolved'
  | 'gym_claimed_with_your_board'
  | 'gym_claim_denied'
  | 'board_setup_changed_by_climber'
  | 'board_access_requested'
  | 'board_access_approved'
  | 'logbook_import_arrived'
  | 'year_recap_ready'
  | 'climb_video_hidden'
  | 'climb_video_taken_down'
  | 'climb_video_stays_down'
  | 'climb_video_restored'
  | 'climb_video_report_resolved'
  | 'climber_report_answered'
  | 'beta_link_taken_off'
  | 'beta_link_report_taken_off'
  | 'beta_link_report_left_on'
  | 'referral_milestone'
  | 'vote_on_climb_video'
  | 'comment_on_climb_video'
  | 'climb_video_for_you'
  | 'climb_video_approved'
  | 'climb_video_not_approved';

export type Notification = {
  uuid: string;
  type: NotificationType;
  actorId?: string | null;
  actorDisplayName?: string | null;
  actorAvatarUrl?: string | null;
  entityType?: SocialEntityType | null;
  entityId?: string | null;
  commentBody?: string | null;
  climbName?: string | null;
  climbUuid?: string | null;
  boardType?: string | null;
  proposalUuid?: string | null;
  /** Type of the proposal this notification is about (grade, classic, benchmark, hide). */
  proposalType?: ProposalType | null;
  /**
   * The proposal's proposedValue — 'true'/'false' for a hide proposal. A hide
   * asking for 'false' is an unhide, which reads nothing like a report.
   */
  proposalValue?: string | null;
  /** Gym name (for gym_claim_approved notifications). */
  gymName?: string | null;
  sprayWallName?: string | null;
  sprayWallUuid?: string | null;
  sprayVersionId?: string | null;
  sprayResetOfWallUuid?: string | null;
  /** What a directory notification (reports, staff actions on boards) is about. */
  directoryNotice?: DirectoryNotice | null;
  /** What a `climb_video_*` notification is about. */
  climbVideoNotice?: ClimbVideoNotice | null;
  /** The comment on a video that this is about, and the one it answers. */
  commentUuid?: string | null;
  parentCommentUuid?: string | null;
  isRead: boolean;
  createdAt: string;
};

export type NotificationConnection = {
  notifications: Notification[];
  totalCount: number;
  unreadCount: number;
  hasMore: boolean;
};

export type GroupedNotificationActor = {
  id: string;
  displayName?: string | null;
  avatarUrl?: string | null;
};

export type GroupedNotification = {
  uuid: string;
  type: NotificationType;
  entityType?: SocialEntityType | null;
  entityId?: string | null;
  actorCount: number;
  actors: GroupedNotificationActor[];
  commentBody?: string | null;
  climbName?: string | null;
  climbUuid?: string | null;
  boardType?: string | null;
  /** Layout the climb was set on — clients need it to build a resolvable board URL. */
  climbLayoutId?: number | null;
  /** Angle the climb was set at, when the setter fixed one (often null). */
  climbAngle?: number | null;
  /** The climb's hold frames, so a row can draw the board art with no second round trip. */
  climbFrames?: string | null;
  /** Sizes the climb fits — Woods numbers holds per size, so the default size draws a different climb. */
  climbCompatibleSizeIds?: number[] | null;
  /**
   * Structured climb characteristics (e.g. 'no_match', 'method_footless').
   * Decode with the CLIMB_CHARACTERISTICS helpers (isNoMatch / getMoonBoardMethod).
   * Drives the Woods rules line and the no-match glyph when a notification opens
   * the play drawer directly, without a climb refetch.
   */
  climbCharacteristics?: string[] | null;
  /** The commented-on entity behind a comment/vote row, so a client can open the thread. */
  threadEntityType?: SocialEntityType | null;
  threadEntityId?: string | null;
  proposalUuid?: string | null;
  /** Type of the proposal this notification is about (grade, classic, benchmark, hide). */
  proposalType?: ProposalType | null;
  /**
   * The proposal's proposedValue — 'true'/'false' for a hide proposal. A hide
   * asking for 'false' is an unhide, which reads nothing like a report.
   */
  proposalValue?: string | null;
  setterUsername?: string | null;
  /** Gym name (for gym_claim_approved notifications). */
  gymName?: string | null;
  sprayWallName?: string | null;
  sprayWallUuid?: string | null;
  sprayVersionId?: string | null;
  sprayResetOfWallUuid?: string | null;
  /** What a directory notification (reports, staff actions on boards) is about. */
  directoryNotice?: DirectoryNotice | null;
  /** What a `climb_video_*` notification is about. */
  climbVideoNotice?: ClimbVideoNotice | null;
  /** The comment on a video that this is about, and the one it answers. */
  commentUuid?: string | null;
  parentCommentUuid?: string | null;
  isRead: boolean;
  createdAt: string;
};

export type GroupedNotificationConnection = {
  groups: GroupedNotification[];
  totalCount: number;
  unreadCount: number;
  hasMore: boolean;
};

export type NotificationEvent = {
  notification: Notification;
};
