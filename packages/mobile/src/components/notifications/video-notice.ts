// The notices about climb videos: a climber hears what happened to their own video, and somebody who
// reported one hears what we did. No actor is ever named, on purpose: neither of them may learn who the
// other one is from us.
//
// Pure, like notification-copy.ts and notification-icon.ts, which hand these types over.

import type { GroupedNotification } from '@boardsesh/shared-schema';
import type { ClimbVideoReportOutcome } from '../../lib/video-post/climb-video-report-requests';
import type { ClimbVideoRemovedReason } from '../../lib/video-post/climb-video-requests';
import type { IconName } from '../icon-map';
import type { CopyDescriptor } from './notification-copy';

/** Written out here because this app's schema does not have them yet: they come with the reports (#9076). */
export const VIDEO_NOTICE_TYPES = [
  'climb_video_hidden',
  'climb_video_taken_down',
  'climb_video_stays_down',
  'climb_video_restored',
  'climb_video_report_resolved',
] as const;
export type VideoNoticeType = (typeof VIDEO_NOTICE_TYPES)[number];

export const isVideoNoticeType = (type: string): type is VideoNoticeType =>
  (VIDEO_NOTICE_TYPES as readonly string[]).includes(type);

/** `ClimbVideoNotice`. How it was when the notice was sent. */
export type VideoNotice = {
  videoId: string;
  removedReason: ClimbVideoRemovedReason | null;
  reportOutcome: ClimbVideoReportOutcome | null;
};

type WithVideoNotice = Pick<GroupedNotification, 'climbName' | 'entityId'> & {
  /** Left out by a feed that does not ask for it yet. */
  climbVideoNotice?: VideoNotice | null;
};

export const videoIdOf = ({ climbVideoNotice, entityId }: WithVideoNotice): string | null =>
  climbVideoNotice?.videoId ?? entityId ?? null;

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
