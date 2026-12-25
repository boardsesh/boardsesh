import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { useClimberDecisions, useClimberReviewQueue } from '../../lib/climber-review/use-climber-review';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { useIsAdmin } from '../../lib/graphql/hooks/use-is-admin';
import { hapticLight } from '../../lib/haptics';
import type { ClimberReportDecision, ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';
import { EmptyState } from '../EmptyState';
import { useChangePosting } from '../moderation/use-change-posting';
import { useQueueDecisions } from '../moderation/use-queue-decisions';
import { QueueLoading, useQueuePlacard } from '../moderation/use-queue-placard';
import { ClimberReportsView, type ClimberReviewRow } from './ClimberReportsView';
import { DealtWithSheet } from './DealtWithSheet';

const LOADING = <QueueLoading />;

const openProfile = ({ climber }: ClimberReviewItem) => {
  hapticLight();
  router.push({ pathname: '/moderation/climber/[userId]', params: { userId: climber.id } });
};

/** Moderation › Reported climbers, for global admins. */
export function ClimberReportsScreen() {
  const { t } = useTranslation('video');
  const { effectiveOffline } = useConnectivity();
  const tell = useTell();
  // The server has the last word.
  const { isAdmin: canReview, isLoading: isAsking } = useIsAdmin();
  const queue = useClimberReviewQueue(canReview);
  const { items, status, refetch, hasNextPage, isFetching, isFetchingNextPage, isRefetching, fetchNextPage } = queue;
  const { decide, setPosting } = useClimberDecisions();
  const { states, run, forget } = useQueueDecisions();
  const { busyClimberId, changePosting } = useChangePosting(setPosting);
  const [dealingWith, setDealingWith] = useState<{ item: ClimberReviewItem; draft?: string } | null>(null);
  /**
   * What they wrote about somebody when it was not saved, so that they don't have to write it again. Also when no
   * card is left: a climber with new reports turns up further down.
   */
  const drafts = useRef(new Map<string, string>());

  const answer = useCallback(
    (item: ClimberReviewItem, decision: ClimberReportDecision, note: string | null) => {
      const { id } = item.climber;
      void run(
        id,
        () => decide(item, decision, note),
        (trouble) => {
          if (trouble === null) {
            drafts.current.delete(id);
          } else if (note !== null) {
            drafts.current.set(id, note);
          }
          // A failed one can be tried again from the sheet. What changed has to be read first.
          setDealingWith((open) => (open?.item.climber.id === id && trouble !== 'failed' ? null : open));
          if (trouble === 'gone' || trouble === 'unsure') {
            void tell(t('review.climbers.tooLate'), trouble === 'gone' ? t('review.climbers.notSaved') : undefined);
          }
        },
      );
    },
    [run, decide, tell, t],
  );
  const startDealingWith = useCallback(
    (item: ClimberReviewItem) => {
      const { id } = item.climber;
      forget(id);
      setDealingWith({ item, draft: drafts.current.get(id) });
    },
    [forget],
  );
  const nothingToDo = useCallback((item: ClimberReviewItem) => answer(item, 'NOTHING_TO_DO', null), [answer]);
  const setPostingFor = useCallback(
    (item: ClimberReviewItem, allowed: boolean) => changePosting(item.climber, allowed),
    [changePosting],
  );
  const refresh = useCallback(() => void refetch(), [refetch]);
  const placard = useQueuePlacard(queue, refresh);
  // One page per end-reach; never drains the queue.
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  // The last card on the page was answered, so there is no list left whose end can be reached.
  const isBetweenPages = items.length === 0 && hasNextPage;
  const shouldTurnPage = isBetweenPages && !isFetching && status !== 'error';
  useEffect(() => {
    if (shouldTurnPage) {
      void fetchNextPage();
    }
  }, [shouldTurnPage, fetchNextPage]);

  const rows = useMemo<ClimberReviewRow[]>(
    () => items.map((item) => ({ item, state: states.get(item.climber.id) ?? 'idle' })),
    [items, states],
  );
  if (isAsking) {
    return LOADING;
  }
  if (!canReview) {
    return <EmptyState size="screen" icon="lock" title={t('review.adminsOnly')} />;
  }
  const state = dealingWith && states.get(dealingWith.item.climber.id);
  return (
    <>
      <ClimberReportsView
        rows={rows}
        busyClimberId={busyClimberId}
        isOffline={effectiveOffline}
        isRefreshing={isRefetching && !isFetchingNextPage}
        isLoadingMore={isFetchingNextPage}
        placard={placard ?? (isBetweenPages ? LOADING : null)}
        onRefresh={refresh}
        onEndReached={loadMore}
        onOpenProfile={openProfile}
        onDealtWith={startDealingWith}
        onNothingToDo={nothingToDo}
        onSetPosting={setPostingFor}
      />
      {dealingWith ? (
        <DealtWithSheet
          key={dealingWith.item.climber.id}
          climber={dealingWith.item.climber}
          draft={dealingWith.draft}
          isOffline={effectiveOffline}
          isWorking={state === 'working'}
          hasFailed={state === 'failed'}
          onSave={(note) => answer(dealingWith.item, 'DEALT_WITH', note)}
          onClose={() => {
            drafts.current.delete(dealingWith.item.climber.id);
            setDealingWith(null);
          }}
        />
      ) : null}
    </>
  );
}
