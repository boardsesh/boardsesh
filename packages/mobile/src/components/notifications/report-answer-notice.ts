// What we tell somebody who reported a climber or a link, and somebody whose link came off a climb. Like
// video-notice.ts: no actor is ever named, and it is handed over by notification-copy.ts and
// notification-icon.ts. The words about a climber don't say what we did, because that would tell on them.

import type { GroupedNotification, NotificationType } from '@boardsesh/shared-schema';
import type { IconName } from '../icon-map';
import type { CopyDescriptor } from './notification-copy';

export const REPORT_ANSWER_TYPES = [
  'climber_report_answered',
  'beta_link_taken_off',
  'beta_link_report_taken_off',
  'beta_link_report_left_on',
] as const satisfies readonly NotificationType[];
export type ReportAnswerType = (typeof REPORT_ANSWER_TYPES)[number];

export const isReportAnswerType = (type: string): type is ReportAnswerType =>
  (REPORT_ANSWER_TYPES as readonly string[]).includes(type);

/** Whoever reported a link or a video goes to its climb. The server leaves out the layout when they can't open it. */
export const isAboutClimbOutOfReach = ({ type, climbLayoutId }: Pick<GroupedNotification, 'type' | 'climbLayoutId'>) =>
  climbLayoutId == null && (isReportAnswerType(type) || type === 'climb_video_report_resolved');

/** The climb has no name here when they can't open it, or not any more. */
export function reportAnswerCopy(
  type: ReportAnswerType,
  { climbName }: Pick<GroupedNotification, 'climbName'>,
): CopyDescriptor {
  const climb = climbName ?? null;
  switch (type) {
    case 'climber_report_answered':
      return { textI18nKey: 'items.climberReportAnswered', params: {} };
    case 'beta_link_taken_off':
      return climb
        ? { textI18nKey: 'items.betaLinkTakenOff', params: { climb } }
        : { textI18nKey: 'items.betaLinkTakenOffGeneric', params: {} };
    case 'beta_link_report_taken_off':
      return climb
        ? { textI18nKey: 'items.betaLinkReportTakenOff', params: { climb } }
        : { textI18nKey: 'items.betaLinkReportTakenOffGeneric', params: {} };
    case 'beta_link_report_left_on':
      return climb
        ? { textI18nKey: 'items.betaLinkReportLeftOn', params: { climb } }
        : { textI18nKey: 'items.betaLinkReportLeftOnGeneric', params: {} };
  }
}

export function reportAnswerIcon(type: ReportAnswerType): IconName {
  switch (type) {
    case 'beta_link_taken_off':
      return 'visibility.off';
    case 'climber_report_answered':
    case 'beta_link_report_taken_off':
    case 'beta_link_report_left_on':
      return 'checkmark.circle.fill';
  }
}
