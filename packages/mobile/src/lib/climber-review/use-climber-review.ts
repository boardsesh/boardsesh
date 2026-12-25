import { useCallback } from 'react';
import { useQueueAnswers, useReviewQueue, type ReviewQueue } from '../moderation/use-review-queue';
import {
  climberReports,
  resolveClimberReports,
  type ClimberReportDecision,
  type ClimberReviewItem,
} from '../user-reports/climber-report-requests';
import { useSetPosting } from '../video-review/use-set-posting';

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
  const setPosting = useSetPosting(change, QUEUE.keyOf);

  const decide = useCallback(
    (seen: ClimberReviewItem, decision: ClimberReportDecision, note: string | null) =>
      answer(seen, () => resolveClimberReports(seen.climber.id, decision, seen.upTo, note)),
    [answer],
  );

  return { decide, setPosting };
}
