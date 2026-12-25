import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimbVideoDecision } from '../../lib/video-post/climb-video-report-requests';
import type { ClimbVideoRemovedReason, ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { choiceFor, type ReviewItem } from '../../lib/video-review/review-queue';
import { useReasonWords } from '../report-problem/use-reason-words';

/** What the queue says about reports. A report is in the words it was sent with. */
export function useReviewWords() {
  const { t } = useTranslation('video');
  const shared = useReasonWords();
  return useMemo(() => {
    const reported: Record<ClimbVideoReportReason, string> = {
      ...shared.reported,
      NOT_THEIRS: t('report.reason.notTheirs'),
    };
    const told: Record<ClimbVideoReportReason, string> = { ...shared.told, NOT_THEIRS: t('takenDown.notTheirs') };
    const outcomes: Record<ClimbVideoDecision, string> = {
      TAKE_DOWN: t('review.tookDown'),
      LEAVE_UP: t('review.leftUp'),
    };
    const status = (reason: ClimbVideoRemovedReason | null) => {
      switch (reason) {
        case null:
          return t('review.up');
        case 'CHECKING':
          return t('review.hidden');
        case 'WALL_OWNER':
          return t('review.offWall');
        default:
          return t('review.down');
      }
    };
    return {
      reported: (reason: ClimbVideoReportReason) => reported[reason] ?? reported.OTHER,
      /** What its climber gets to read. */
      told: (reason: ClimbVideoReportReason) => told[reason],
      outcome: (outcome: ClimbVideoDecision) => outcomes[outcome],
      /** Where the video is now. */
      status,
      /** What the two decisions do to this one. */
      decisions: (item: ReviewItem) => {
        switch (choiceFor(item)) {
          case 'close-only':
            return { takeDown: null, leaveUp: t('review.close') };
          case 'appeal':
            return { takeDown: t('review.keepDown'), leaveUp: t('review.putBack') };
          case 'usual':
            return {
              takeDown: t('review.takeDown'),
              leaveUp: item.video.removedReason === null ? t('review.leaveUp') : t('review.putBack'),
            };
        }
      },
    };
  }, [t, shared]);
}
