import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useTell } from '../../hooks/use-tell';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { useIsAdmin } from '../../lib/graphql/hooks/use-is-admin';
import type { ClimbVideoDecision, ClimbVideoPostingStop } from '../../lib/video-post/climb-video-report-requests';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { askForReviewLinks, type ReviewItem } from '../../lib/video-review/review-queue';
import { usePostingStops, useVideoDecisions, useVideoReviewQueue } from '../../lib/video-review/use-video-review';
import { useConfirm } from '../../providers/dialog-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';
import { openVideo } from '../video-player/open-video';
import { TakeDownSheet } from './TakeDownSheet';
import { VideoReportsView, type ReviewRow } from './VideoReportsView';
import type { ReviewState } from './VideoReviewCard';

const NO_STATES: ReadonlyMap<string, ReviewState> = new Map();
/** The same object each time: the player asks again when it is another one. */
const REVIEW = { askForLinks: askForReviewLinks };

const watch = ({ video }: ReviewItem) =>
  openVideo({
    // Watched as it is on the climb. Nothing on the player is about the admin.
    video: shownRow({ ...video, isMine: false, removedReason: null, removedUntil: null, appeal: null }),
    review: REVIEW,
  });

const styles = StyleSheet.create({ loading: { paddingVertical: spacing[8] } });
const loading = (
  <View style={styles.loading}>
    <ActivityIndicator size="large" />
  </View>
);

/** Community › Reported videos, for global admins. */
export function VideoReportsScreen() {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { effectiveOffline } = useConnectivity();
  const confirm = useConfirm();
  const tell = useTell();
  // The server has the last word.
  const { isAdmin: canReview, isLoading: isAsking } = useIsAdmin();
  const queue = useVideoReviewQueue(canReview);
  const { items, refetch, hasNextPage, isFetchingNextPage, isRefetching, fetchNextPage } = queue;
  const { stops, refetch: refetchStops, ...stopped } = usePostingStops(canReview);
  const offline = useOfflineQueryState(queue);
  const { decide, setPosting } = useVideoDecisions();

  const [states, setStates] = useState(NO_STATES);
  const [busyClimberId, setBusyClimberId] = useState<string | null>(null);
  const [takingDown, setTakingDown] = useState<ReviewItem | null>(null);
  const busy = useRef(new Set<string>());
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  const setState = (id: string, state: ReviewState) => setStates((before) => new Map(before).set(id, state));

  const run = async (item: ReviewItem, decision: ClimbVideoDecision, reason: ClimbVideoReportReason | null) => {
    const { id } = item.video;
    if (busy.current.has(id)) {
      return;
    }
    busy.current.add(id);
    setState(id, 'working');
    const trouble = await decide(item, decision, reason);
    busy.current.delete(id);
    if (!isOpen.current) {
      return;
    }
    setState(id, trouble === 'changed' || trouble === 'failed' ? trouble : 'idle');
    // A failed one can be tried again from the sheet. What changed has to be read first.
    setTakingDown((open) => (open?.video.id === id && trouble !== 'failed' ? null : open));
    if (trouble === 'gone') {
      await tell(t('review.gone'));
    }
  };

  const changePosting = async (climber: ClimbVideoPostingStop['climber'], allowed: boolean) => {
    if (busyClimberId !== null) {
      return;
    }
    const name = climber.displayName?.trim() || t('compare.climber');
    const account = captureAuthCredentialGeneration();
    const isSure =
      allowed ||
      (await confirm({
        title: t('review.stopTitle', { name }),
        message: t('review.stopBody'),
        confirmLabel: t('review.stopConfirm'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      }));
    if (!isSure || !isAuthCredentialGenerationCurrent(account)) {
      return;
    }
    setBusyClimberId(climber.id);
    const trouble = await setPosting(climber, allowed);
    setBusyClimberId(null);
    if (trouble !== null) {
      await tell(t('review.failed'));
    }
  };

  const latest = useRef({ run, changePosting });
  latest.current = { run, changePosting };
  const startTakeDown = useCallback((item: ReviewItem) => {
    setStates((before) => new Map(before).set(item.video.id, 'idle'));
    setTakingDown(item);
  }, []);
  const leaveUp = useCallback((item: ReviewItem) => void latest.current.run(item, 'LEAVE_UP', null), []);
  const setPostingFor = useCallback(
    (item: ReviewItem, allowed: boolean) => void latest.current.changePosting(item.video.climber, allowed),
    [],
  );
  const allowPosting = useCallback(
    (climber: ClimbVideoPostingStop['climber']) => void latest.current.changePosting(climber, true),
    [],
  );
  const refresh = useCallback(() => {
    void refetch();
    void refetchStops();
  }, [refetch, refetchStops]);
  // One page per end-reach; never drains the queue.
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const rows = useMemo<ReviewRow[]>(
    () => items.map((item) => ({ item, state: states.get(item.video.id) ?? 'idle' })),
    [items, states],
  );
  if (isAsking) {
    return loading;
  }
  if (!canReview) {
    return <EmptyState size="screen" icon="lock" title={t('review.adminsOnly')} />;
  }
  const placard = () => {
    if (offline.isBlocked && offline.reason) {
      return <OfflineState reason={offline.reason} onRetry={refresh} />;
    }
    if (queue.isPending) {
      return loading;
    }
    return queue.isError ? (
      <EmptyState
        size="section"
        icon="error"
        title={t('review.loadFailed')}
        actions={<Button title={common('actions.retry')} onPress={refresh} />}
      />
    ) : null;
  };
  const state = takingDown && states.get(takingDown.video.id);
  return (
    <>
      <VideoReportsView
        rows={rows}
        stops={stops}
        hasMoreStops={stopped.hasNextPage}
        isLoadingStops={stopped.isFetchingNextPage}
        busyClimberId={busyClimberId}
        isOffline={effectiveOffline}
        isRefreshing={isRefetching && !isFetchingNextPage}
        isLoadingMore={isFetchingNextPage}
        placard={placard()}
        onRefresh={refresh}
        onEndReached={loadMore}
        onMoreStops={() => void stopped.fetchNextPage()}
        onAllowPosting={allowPosting}
        onWatch={watch}
        onTakeDown={startTakeDown}
        onLeaveUp={leaveUp}
        onSetPosting={setPostingFor}
      />
      {takingDown ? (
        <TakeDownSheet
          key={takingDown.video.id}
          item={takingDown}
          isOffline={effectiveOffline}
          isWorking={state === 'working'}
          hasFailed={state === 'failed'}
          onTakeDown={(reason) => void run(takingDown, 'TAKE_DOWN', reason)}
          onClose={() => setTakingDown(null)}
        />
      ) : null}
    </>
  );
}
