import { useCallback, useMemo } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import {
  useDecideOnGymNotice,
  useGymNoticeReviewQueue,
  type GymNoticeReportDecision,
  type GymNoticeReviewItem,
} from '../../lib/gym-notices/use-gym-notice-review';
import { hapticLight } from '../../lib/haptics';
import { useConfirm } from '../../providers/dialog-provider';
import { useQueueDecisions } from '../moderation/use-queue-decisions';
import { useQueueGate } from '../moderation/use-queue-gate';
import { useQueuePages } from '../moderation/use-queue-pages';
import { useSayTooLate } from '../moderation/use-say-too-late';
import { GymNoticeReviewView, type GymNoticeReviewRow } from './GymNoticeReviewView';

const openGym = ({ gymUuid }: GymNoticeReviewItem) => {
  hapticLight();
  router.push({ pathname: '/moderation/gym/[gym]', params: { gym: gymUuid } });
};
const openAuthor = ({ author }: GymNoticeReviewItem) => {
  if (author) {
    hapticLight();
    router.push({ pathname: '/moderation/climber/[userId]', params: { userId: author.id } });
  }
};

/** Moderation › Reported gym notices, for global admins. */
export function GymNoticeReviewScreen() {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { effectiveOffline } = useConnectivity();
  const confirm = useConfirm();
  const sayTooLate = useSayTooLate();
  const { canReview, closed } = useQueueGate();
  const queue = useGymNoticeReviewQueue(canReview);
  const { items } = queue;
  const pages = useQueuePages(queue);
  const decide = useDecideOnGymNotice();
  const { states, run } = useQueueDecisions();

  const answer = useCallback(
    (item: GymNoticeReviewItem, decision: GymNoticeReportDecision) =>
      void run(item.noticeUuid, () => decide(item, decision), sayTooLate),
    [run, decide, sayTooLate],
  );
  const keep = useCallback((item: GymNoticeReviewItem) => answer(item, 'KEEP'), [answer]);
  const remove = useCallback(
    async (item: GymNoticeReviewItem) => {
      const account = captureAuthCredentialGeneration();
      const isSure = await confirm({
        title: t('review.notices.removeTitle'),
        message: t('review.notices.removeBody', { gym: item.gymName }),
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
  const rows = useMemo<GymNoticeReviewRow[]>(
    () => items.map((item) => ({ item, state: states.get(item.noticeUuid) ?? 'idle' })),
    [items, states],
  );
  return (
    closed ?? (
      <GymNoticeReviewView
        {...pages}
        rows={rows}
        isOffline={effectiveOffline}
        onOpenGym={openGym}
        onOpenAuthor={openAuthor}
        onRemove={remove}
        onKeep={keep}
      />
    )
  );
}
