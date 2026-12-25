import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  CommentReportDecision,
  CommentReportReason,
  CommentReviewItem,
} from '../../lib/comment-review/comment-review-requests';

/** What the queue says about reports on a comment. A report is in the words it was sent with. */
export function useCommentReviewWords() {
  const { t } = useTranslation('video');
  return useMemo(() => {
    const reasons: Record<CommentReportReason, string> = {
      ABUSE: t('review.comments.reason.abuse'),
      SEXUAL: t('review.comments.reason.sexual'),
      CHILD_OR_PRIVATE: t('review.comments.reason.childOrPrivate'),
      SPAM: t('review.comments.reason.spam'),
      OTHER: t('review.comments.reason.other'),
    };
    const places: Record<CommentReviewItem['entityType'], string> = {
      climb_video: t('review.comments.on.climb_video'),
      climb: t('review.comments.on.climb'),
      tick: t('review.comments.on.tick'),
      session: t('review.comments.on.session'),
      playlist_climb: t('review.comments.on.playlist_climb'),
      board: t('review.comments.on.board'),
      gym: t('review.comments.on.gym'),
      proposal: t('review.comments.on.proposal'),
      comment: t('review.comments.on.comment'),
    };
    const outcomes: Record<CommentReportDecision, string> = {
      REMOVE: t('review.comments.removed'),
      KEEP: t('review.comments.kept'),
    };
    return {
      // A server that is newer than the app can know more of both.
      reported: (reason: CommentReportReason) => reasons[reason] ?? reasons.OTHER,
      place: (entityType: CommentReviewItem['entityType']) => places[entityType] ?? t('review.comments.on.other'),
      outcome: (decision: CommentReportDecision) => outcomes[decision],
    };
  }, [t]);
}
