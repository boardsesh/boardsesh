import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useQueueAnswers, useReviewQueue, type ReviewQueue } from '../moderation/use-review-queue';
import { useSetPosting } from '../video-review/use-set-posting';
import {
  commentReports,
  resolveCommentReports,
  type CommentReportDecision,
  type CommentReviewItem,
} from './comment-review-requests';

const QUEUE: ReviewQueue<CommentReviewItem> = {
  name: 'commentReports',
  load: commentReports,
  keyOf: ({ commentUuid }) => commentUuid,
  changedCode: 'COMMENT_REPORTS_CHANGED',
  source: 'comment-report',
};
const authorIdOf = ({ author }: CommentReviewItem) => author.id;

export const useCommentReviewQueue = (isAllowed: boolean) => useReviewQueue(QUEUE, isAllowed);

/** What an admin can do. Both resolve what there is to say about it, or null. */
export function useCommentDecisions() {
  const client = useQueryClient();
  const { answer, change } = useQueueAnswers(QUEUE);
  const setPosting = useSetPosting(change, authorIdOf);

  const decide = useCallback(
    async (seen: CommentReviewItem, decision: CommentReportDecision) => {
      const { commentUuid, entityType, entityId, upTo } = seen;
      const isRemoval = decision === 'REMOVE';
      const trouble = await answer(
        seen,
        () => resolveCommentReports(commentUuid, decision, upTo),
        // Taking the comment away answers every report on it, also the ones that came in since.
        isRemoval ? (item) => item.commentUuid === commentUuid : undefined,
      );
      if (isRemoval && trouble === null) {
        void client.invalidateQueries({ queryKey: ['comments', entityType, entityId] });
      }
      return trouble;
    },
    [answer, client],
  );
  return { decide, setPosting };
}
