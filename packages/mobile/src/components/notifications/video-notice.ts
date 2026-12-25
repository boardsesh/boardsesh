// The notices about climb videos: a climber hears what happened to their own video, and somebody who
// reported one hears what we did. Those never name an actor, on purpose: neither of them may learn who the
// other one is from us. The likes and comments, which do, are only opened from here.
//
// Pure, like notification-copy.ts and notification-icon.ts, which hand these types over.

import type { GroupedNotification, NotificationType } from '@boardsesh/shared-schema';
import type { IconName } from '../icon-map';
import type { CopyDescriptor } from './notification-copy';
import type { OpenVideoNotice } from './use-open-video-notice';

export const VIDEO_NOTICE_TYPES = [
  'climb_video_hidden',
  'climb_video_taken_down',
  'climb_video_stays_down',
  'climb_video_restored',
  'climb_video_report_resolved',
] as const satisfies readonly NotificationType[];
export type VideoNoticeType = (typeof VIDEO_NOTICE_TYPES)[number];

export const isVideoNoticeType = (type: string): type is VideoNoticeType =>
  (VIDEO_NOTICE_TYPES as readonly string[]).includes(type);

/** `climbVideoNotice` is how it was when the notice was sent. */
type WithVideoNotice = Pick<GroupedNotification, 'climbName' | 'entityId' | 'climbVideoNotice'>;

export const videoIdOf = ({ climbVideoNotice, entityId }: WithVideoNotice): string | null =>
  climbVideoNotice?.videoId ?? entityId ?? null;

/** What a tap on this row opens in the player. Null for a row that isn't about a video they can go to. */
export function videoNoticeOf(notification: GroupedNotification, openClimb: () => void): OpenVideoNotice | null {
  const { type, entityType, commentUuid = null, parentCommentUuid = null } = notification;
  const videoId = videoIdOf(notification);
  // What came of a report opens the climb: that video is never on their screens again.
  if (videoId === null || type === 'climb_video_report_resolved') {
    return null;
  }
  if (type === 'comment_on_climb_video' || (type === 'comment_reply' && entityType === 'climb_video')) {
    return { videoId, commentsAt: { commentUuid, parentCommentUuid } };
  }
  if (type === 'vote_on_climb_video') {
    return { videoId, openInstead: openClimb };
  }
  return isVideoNoticeType(type) ? { videoId } : null;
}

/** Without the notice, or the name of the climb, the row says what it still can. */
export function videoNoticeCopy(type: VideoNoticeType, notification: WithVideoNotice): CopyDescriptor {
  const climb = notification.climbName ?? null;
  const notice = notification.climbVideoNotice ?? null;
  switch (type) {
    case 'climb_video_hidden':
      return climb
        ? { textI18nKey: 'items.climbVideoHidden', params: { climb } }
        : { textI18nKey: 'items.climbVideoHiddenGeneric', params: {} };
    case 'climb_video_taken_down':
      if (notice?.removedReason === 'WALL_OWNER') {
        return climb
          ? { textI18nKey: 'items.climbVideoOffWall', params: { climb } }
          : { textI18nKey: 'items.climbVideoOffWallGeneric', params: {} };
      }
      return climb
        ? { textI18nKey: 'items.climbVideoTakenDown', params: { climb } }
        : { textI18nKey: 'items.climbVideoTakenDownGeneric', params: {} };
    case 'climb_video_stays_down':
      return climb
        ? { textI18nKey: 'items.climbVideoStaysDown', params: { climb } }
        : { textI18nKey: 'items.climbVideoStaysDownGeneric', params: {} };
    case 'climb_video_restored':
      return climb
        ? { textI18nKey: 'items.climbVideoRestored', params: { climb } }
        : { textI18nKey: 'items.climbVideoRestoredGeneric', params: {} };
    case 'climb_video_report_resolved':
      // Often without the climb: whoever reports a video can block its climber too, and lose their wall.
      switch (notice?.reportOutcome) {
        case 'TAKEN_DOWN':
          return climb
            ? { textI18nKey: 'items.climbVideoReportTakenDown', params: { climb } }
            : { textI18nKey: 'items.climbVideoReportTakenDownGeneric', params: {} };
        case 'LEFT_UP':
          // It can follow on a TAKEN_DOWN, after an appeal, so the words may not say that it stayed up.
          return climb
            ? { textI18nKey: 'items.climbVideoReportLeftUp', params: { climb } }
            : { textI18nKey: 'items.climbVideoReportLeftUpGeneric', params: {} };
        case 'GONE':
          return climb
            ? { textI18nKey: 'items.climbVideoReportGone', params: { climb } }
            : { textI18nKey: 'items.climbVideoReportGoneGeneric', params: {} };
        default:
          return { textI18nKey: 'items.climbVideoReportGeneric', params: {} };
      }
  }
}

export function videoNoticeIcon(type: VideoNoticeType): IconName {
  switch (type) {
    case 'climb_video_hidden':
    case 'climb_video_taken_down':
    case 'climb_video_stays_down':
      return 'visibility.off';
    case 'climb_video_restored':
      return 'video';
    case 'climb_video_report_resolved':
      return 'checkmark.circle.fill';
  }
}
