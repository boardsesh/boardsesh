// What we tell somebody who reported a climber. Like video-notice.ts: no actor is ever named, and it is
// handed over by notification-copy.ts and notification-icon.ts. The words don't say what we did, because
// that would tell on whoever they reported.

import type { NotificationType } from '@boardsesh/shared-schema';
import type { IconName } from '../icon-map';
import type { CopyDescriptor } from './notification-copy';

export const REPORT_ANSWER_TYPES = ['climber_report_answered'] as const satisfies readonly NotificationType[];
export type ReportAnswerType = (typeof REPORT_ANSWER_TYPES)[number];

export const isReportAnswerType = (type: string): type is ReportAnswerType =>
  (REPORT_ANSWER_TYPES as readonly string[]).includes(type);

export function reportAnswerCopy(type: ReportAnswerType): CopyDescriptor {
  switch (type) {
    case 'climber_report_answered':
      return { textI18nKey: 'items.climberReportAnswered', params: {} };
  }
}

export function reportAnswerIcon(type: ReportAnswerType): IconName {
  switch (type) {
    case 'climber_report_answered':
      return 'checkmark.circle.fill';
  }
}
