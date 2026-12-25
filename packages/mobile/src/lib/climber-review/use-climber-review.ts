import { useCallback } from 'react';
import { useQueueAnswers, useReviewQueue, type ReviewQueue } from '../moderation/use-review-queue';
import {
  climberReports,
  resolveClimberReports,
  type ClimberReportDecision,
  type ClimberReviewItem,
} from '../user-reports/climber-report-requests';
import { useVideoDecisions } from '../video-review/use-video-review';

const QUEUE: ReviewQueue<ClimberReviewItem> = {
  name: 'climberReports',
  load: climberReports,
  keyOf: ({ climber }) => climber.id,
  changedCode: 'CLIMBER_REPORTS_CHANGED',
  source: 'climber-report',
};

export const useClimberReviewQueue = (isAllowed: boolean) => useReviewQueue(QUEUE, isAllowed);

/** What an admin can do. Both resolve what there is to say about it, or null. */
export function useClimberDecisions() {
  const { answer, change } = useQueueAnswers(QUEUE);
  const { setPosting: setVideoPosting } = useVideoDecisions();

  const decide = useCallback(
    (seen: ClimberReviewItem, decision: ClimberReportDecision, note: string | null) =>
      answer(seen, () => resolveClimberReports(seen.climber.id, decision, seen.upTo, note)),
    [answer],
  );

  const setPosting = useCallback(
    async (climber: ClimberReviewItem['climber'], allowed: boolean) => {
      const trouble = await setVideoPosting(climber, allowed);
      if (trouble === null) {
        change((items) =>
          items.map((item) => (item.climber.id === climber.id ? { ...item, postingStopped: !allowed } : item)),
        );
      }
      return trouble;
    },
    [setVideoPosting, change],
  );
  return { decide, setPosting };
}
