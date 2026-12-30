import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  GET_GYM_NOTICE_REPORTS,
  RESOLVE_GYM_NOTICE_REPORTS,
  type GymNoticeReport as SchemaGymNoticeReport,
  type GymNoticeReportDecision,
  type GymNoticeReviewItem as SchemaGymNoticeReviewItem,
  type GymNoticeReviewPage as SchemaGymNoticeReviewPage,
} from '@boardsesh/graphql/operations/gym-notices';
import { getHttpClient } from '../graphql/client';
import { useQueueAnswers, useReviewQueue, type ReviewQueue } from '../moderation/use-review-queue';
import type { ServerAnswer } from '../video-post/server-answer';
import { refreshGymNotices } from './use-gym-notice';

export type { GymNoticeReportDecision };
export type GymNoticeReport = ServerAnswer<SchemaGymNoticeReport>;
export type GymNoticeReviewItem = ServerAnswer<SchemaGymNoticeReviewItem>;
type GymNoticeReviewPage = ServerAnswer<SchemaGymNoticeReviewPage>;

const QUEUE: ReviewQueue<GymNoticeReviewItem> = {
  name: 'gymNoticeReports',
  load: async (limit, cursor) => {
    const variables = { limit, cursor };
    const answer = await getHttpClient().request<{ gymNoticeReports: GymNoticeReviewPage }>(
      GET_GYM_NOTICE_REPORTS,
      variables,
    );
    return answer.gymNoticeReports;
  },
  keyOf: ({ noticeUuid }) => noticeUuid,
  changedCode: 'GYM_NOTICE_REPORTS_CHANGED',
  source: 'gym-notice-report',
};

/** The notice that waits longest first. */
export const useGymNoticeReviewQueue = (isAllowed: boolean) => useReviewQueue(QUEUE, isAllowed);

/** Answers every report on a notice that waits. Resolves what there is to say about it, or null. */
export function useDecideOnGymNotice() {
  const client = useQueryClient();
  const { answer } = useQueueAnswers(QUEUE);
  return useCallback(
    async (seen: GymNoticeReviewItem, decision: GymNoticeReportDecision) => {
      const { noticeUuid } = seen;
      const trouble = await answer(
        seen,
        () => getHttpClient().request(RESOLVE_GYM_NOTICE_REPORTS, { noticeUuid, decision }),
        // A notice never changes, so the answer goes for the reports that came in since as well.
        (item) => item.noticeUuid === noticeUuid,
      );
      if (decision === 'REMOVE' && trouble === null) {
        void refreshGymNotices(client);
      }
      return trouble;
    },
    [answer, client],
  );
}
