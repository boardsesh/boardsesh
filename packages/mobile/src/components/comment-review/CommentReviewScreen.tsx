import { useCallback, useMemo } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { CommentReportDecision, CommentReviewItem } from '../../lib/comment-review/comment-review-requests';
import { useCommentDecisions, useCommentReviewQueue } from '../../lib/comment-review/use-comment-review';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { hapticLight } from '../../lib/haptics';
import { useConfirm } from '../../providers/dialog-provider';
import { useChangePosting } from '../moderation/use-change-posting';
import { useQueueDecisions } from '../moderation/use-queue-decisions';
import { useQueueGate } from '../moderation/use-queue-gate';
import { useQueuePages } from '../moderation/use-queue-pages';
import { useSayTooLate } from '../moderation/use-say-too-late';
import { CommentReviewView, type CommentReviewRow } from './CommentReviewView';
import { ReportedThreadSheet } from './ReportedThreadSheet';
import { useOpenPlace } from './use-open-place';

const openProfileOf = (userId: string) => router.push({ pathname: '/moderation/climber/[userId]', params: { userId } });

const openAuthor = ({ author }: CommentReviewItem) => {
  hapticLight();
  openProfileOf(author.id);
};

/** Moderation › Reported comments, for global admins. */
export function CommentReviewScreen() {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { effectiveOffline } = useConnectivity();
  const confirm = useConfirm();
  const sayTooLate = useSayTooLate();
  const { canReview, closed } = useQueueGate();
  const queue = useCommentReviewQueue(canReview);
  const { items } = queue;
  const pages = useQueuePages(queue);
  const { decide, setPosting } = useCommentDecisions();
  const { states, run } = useQueueDecisions();
  const { busyClimberId, changePosting } = useChangePosting(setPosting);
  const { openPlace, openingUuid, thread, closeThread } = useOpenPlace();

  const answer = useCallback(
    (item: CommentReviewItem, decision: CommentReportDecision) =>
      void run(item.commentUuid, () => decide(item, decision), sayTooLate),
    [run, decide, sayTooLate],
  );
  const keep = useCallback((item: CommentReviewItem) => answer(item, 'KEEP'), [answer]);
  const remove = useCallback(
    async (item: CommentReviewItem) => {
      const account = captureAuthCredentialGeneration();
      const isSure = await confirm({
        title: t('review.comments.removeTitle'),
        message: t('review.comments.removeBody'),
        confirmLabel: t('review.comments.remove'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
      if (isSure && isAuthCredentialGenerationCurrent(account)) {
        answer(item, 'REMOVE');
      }
    },
    [confirm, answer, t, common],
  );
  const setPostingFor = useCallback(
    (item: CommentReviewItem, allowed: boolean) => changePosting(item.author, allowed),
    [changePosting],
  );
  const rows = useMemo<CommentReviewRow[]>(
    () => items.map((item) => ({ item, state: states.get(item.commentUuid) ?? 'idle' })),
    [items, states],
  );
  if (closed) {
    return closed;
  }
  return (
    <>
      <CommentReviewView
        {...pages}
        rows={rows}
        openingUuid={openingUuid}
        busyClimberId={busyClimberId}
        isOffline={effectiveOffline}
        onOpenProfile={openAuthor}
        onOpenPlace={openPlace}
        onRemove={remove}
        onKeep={keep}
        onSetPosting={setPostingFor}
      />
      <ReportedThreadSheet thread={thread} onOpenProfile={openProfileOf} onClose={closeThread} />
    </>
  );
}
