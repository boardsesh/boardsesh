import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { useIsAdmin } from '../../lib/graphql/hooks/use-is-admin';
import type { ClimbVideoDecision, ClimbVideoPostingStop } from '../../lib/video-post/climb-video-report-requests';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { askForReviewLinks, type ReviewItem } from '../../lib/video-review/review-queue';
import { usePostingStops, useVideoDecisions, useVideoReviewQueue } from '../../lib/video-review/use-video-review';
import { EmptyState } from '../EmptyState';
import { useChangePosting } from '../moderation/use-change-posting';
import { useQueueDecisions } from '../moderation/use-queue-decisions';
import { QueueLoading, useQueuePlacard } from '../moderation/use-queue-placard';
import { openVideo } from '../video-player/open-video';
import { TakeDownSheet } from './TakeDownSheet';
import { VideoReportsView, type ReviewRow } from './VideoReportsView';

/** The same object each time: the player asks again when it is another one. */
const REVIEW = { askForLinks: askForReviewLinks };

const watch = ({ video }: ReviewItem) =>
  openVideo({
    // Watched as it is on the climb. Nothing on the player is about the admin.
    video: shownRow({ ...video, isMine: false, removedReason: null, removedUntil: null, appeal: null }),
    review: REVIEW,
  });

/** Community › Reported videos, for global admins. */
export function VideoReportsScreen() {
  const { t } = useTranslation('video');
  const { effectiveOffline } = useConnectivity();
  const tell = useTell();
  // The server has the last word.
  const { isAdmin: canReview, isLoading: isAsking } = useIsAdmin();
  const queue = useVideoReviewQueue(canReview);
  const { items, refetch, hasNextPage, isFetchingNextPage, isRefetching, fetchNextPage } = queue;
  const { stops, refetch: refetchStops, ...stopped } = usePostingStops(canReview);
  const { decide, setPosting } = useVideoDecisions();

  const { states, run, forget } = useQueueDecisions();
  const { busyClimberId, changePosting } = useChangePosting(setPosting);
  const [takingDown, setTakingDown] = useState<ReviewItem | null>(null);

  const answer = useCallback(
    (item: ReviewItem, decision: ClimbVideoDecision, reason: ClimbVideoReportReason | null) => {
      const { id } = item.video;
      void run(
        id,
        () => decide(item, decision, reason),
        (trouble) => {
          // A failed one can be tried again from the sheet. What changed has to be read first.
          setTakingDown((open) => (open?.video.id === id && trouble !== 'failed' ? null : open));
          if (trouble === 'gone') {
            void tell(t('review.gone'));
          }
        },
      );
    },
    [run, decide, tell, t],
  );
  const startTakeDown = useCallback(
    (item: ReviewItem) => {
      forget(item.video.id);
      setTakingDown(item);
    },
    [forget],
  );
  const leaveUp = useCallback((item: ReviewItem) => answer(item, 'LEAVE_UP', null), [answer]);
  const setPostingFor = useCallback(
    (item: ReviewItem, allowed: boolean) => changePosting(item.video.climber, allowed),
    [changePosting],
  );
  const allowPosting = useCallback(
    (climber: ClimbVideoPostingStop['climber']) => changePosting(climber, true),
    [changePosting],
  );
  const refresh = useCallback(() => {
    void refetch();
    void refetchStops();
  }, [refetch, refetchStops]);
  const placard = useQueuePlacard(queue, refresh);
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
    return <QueueLoading />;
  }
  if (!canReview) {
    return <EmptyState size="screen" icon="lock" title={t('review.adminsOnly')} />;
  }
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
        placard={placard}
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
          onTakeDown={(reason) => answer(takingDown, 'TAKE_DOWN', reason)}
          onClose={() => setTakingDown(null)}
        />
      ) : null}
    </>
  );
}
