import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isBetaVideoUrl } from '@boardsesh/shared-schema';
import { useTell } from '../../hooks/use-tell';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { useIsAdmin } from '../../lib/graphql/hooks/use-is-admin';
import { hapticLight } from '../../lib/haptics';
import type {
  BetaLinkDecision,
  BetaLinkReportReason,
  BetaLinkReviewItem,
} from '../../lib/link-reports/beta-link-report-requests';
import { linkReviewKey } from '../../lib/link-reports/report-link';
import { useLinkDecision, useLinkReviewQueue } from '../../lib/link-review/use-link-review';
import { openValidatedUrl } from '../../lib/open-external-link';
import { EmptyState } from '../EmptyState';
import { useQueueDecisions } from '../moderation/use-queue-decisions';
import { useQueuePages } from '../moderation/use-queue-pages';
import { QueueLoading } from '../moderation/use-queue-placard';
import { LinkReportsView, type LinkReviewRow } from './LinkReportsView';
import { TakeOffSheet } from './TakeOffSheet';

/** Moderation › Reported links, for global admins. */
export function LinkReportsScreen() {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { effectiveOffline } = useConnectivity();
  const tell = useTell();
  // The server has the last word.
  const { isAdmin: canReview, isLoading: isAsking } = useIsAdmin();
  const queue = useLinkReviewQueue(canReview);
  const { items } = queue;
  const pages = useQueuePages(queue);
  const decide = useLinkDecision();
  const { states, run, forget } = useQueueDecisions();
  const [takingOff, setTakingOff] = useState<BetaLinkReviewItem | null>(null);

  const answer = useCallback(
    (item: BetaLinkReviewItem, decision: BetaLinkDecision, reason: BetaLinkReportReason | null) => {
      const key = linkReviewKey(item);
      void run(
        key,
        () => decide(item, decision, reason),
        (trouble) => {
          // A failed one can be tried again from the sheet. What changed has to be read first.
          setTakingOff((open) => (open && linkReviewKey(open) === key && trouble !== 'failed' ? null : open));
          if (trouble === 'gone' || trouble === 'unsure') {
            void tell(t('review.tooLate'), trouble === 'gone' ? t('review.notSaved') : undefined);
          }
        },
      );
    },
    [run, decide, tell, t],
  );
  const startTakingOff = useCallback(
    (item: BetaLinkReviewItem) => {
      forget(linkReviewKey(item));
      setTakingOff(item);
    },
    [forget],
  );
  const leaveOn = useCallback((item: BetaLinkReviewItem) => answer(item, 'LEAVE_ON', null), [answer]);
  const open = useCallback(
    async ({ link }: BetaLinkReviewItem) => {
      hapticLight();
      if (!(await openValidatedUrl(link, isBetaVideoUrl))) {
        await tell(session('mobile.betaVideos.openError'));
      }
    },
    [tell, session],
  );
  const rows = useMemo<LinkReviewRow[]>(
    () => items.map((item) => ({ item, state: states.get(linkReviewKey(item)) ?? 'idle' })),
    [items, states],
  );
  if (isAsking) {
    return <QueueLoading />;
  }
  if (!canReview) {
    return <EmptyState size="screen" icon="lock" title={t('review.adminsOnly')} />;
  }
  const state = takingOff && states.get(linkReviewKey(takingOff));
  return (
    <>
      <LinkReportsView
        {...pages}
        rows={rows}
        isOffline={effectiveOffline}
        onOpen={open}
        onTakeOff={startTakingOff}
        onLeaveOn={leaveOn}
      />
      {takingOff ? (
        <TakeOffSheet
          key={linkReviewKey(takingOff)}
          item={takingOff}
          isOffline={effectiveOffline}
          isWorking={state === 'working'}
          hasFailed={state === 'failed'}
          onTakeOff={(reason) => answer(takingOff, 'TAKE_OFF', reason)}
          onClose={() => setTakingOff(null)}
        />
      ) : null}
    </>
  );
}
