import { useCallback, useEffect, useMemo, useSyncExternalStore, type ComponentProps } from 'react';
import { useArchive } from '../../lib/attempts/use-archive';
import { OwnEnd } from './EndPage';
import type { OwnToWatch, VideoToWatch } from './open-video';
import { PagedAttempt } from './PagedAttempt';
import type { LiveList } from './use-video-list';
import { VideoPager, type EndTurns, type OwnPages } from './VideoPager';

type OwnVideosPagerProps = { toWatch: OwnToWatch; generation: number; onClose: () => void };

/** The climber's own videos, posted and private, in the order of the list they came from, and then the last page. */
export default function OwnVideosPager({ toWatch, generation, onClose }: OwnVideosPagerProps) {
  const { own, leaveClimb } = toWatch;
  const { owner, start, loadMore } = own;
  const { pages, rest, canLoad } = useSyncExternalStore(own.subscribe, own.now, own.now);
  const archive = useArchive();
  const theirs = owner !== null && archive?.owner === owner ? archive : null;
  const isGone = owner !== null && theirs === null;
  useEffect(() => {
    if (isGone) {
      onClose();
    }
  }, [isGone, onClose]);

  const videos = useMemo(() => pages.flatMap((page) => (page.kind === 'posted' ? page.video : [])), [pages]);
  const first = videos.at(0);
  const opened = useMemo<VideoToWatch | null>(() => (first ? { video: first, leaveClimb } : null), [first, leaveClimb]);
  const list = useMemo<LiveList>(
    () => ({
      videos,
      rest: rest === 'paused' ? 'coming' : rest,
      // Another function for each answer: a page of logs without a video leaves them as near to the end.
      loadMore: canLoad ? () => loadMore() : null,
      tryAgain: loadMore,
    }),
    [videos, rest, canLoad, loadMore],
  );
  const render = useCallback<OwnPages['render']>(
    ({ attempt, seeAttempts }, place, turn) =>
      theirs && (
        <PagedAttempt
          {...turn}
          attempt={attempt}
          archive={theirs}
          seeAttempts={seeAttempts}
          place={place}
          onClose={onClose}
        />
      ),
    [theirs, onClose],
  );
  const shown = useMemo(() => ({ pages, start, render }), [pages, start, render]);
  const renderEnd = useCallback<NonNullable<ComponentProps<typeof VideoPager>['renderEnd']>>(
    (end: EndTurns) => <OwnEnd {...end} rest={rest} onLoadMore={loadMore} />,
    [rest, loadMore],
  );
  return isGone ? null : (
    <VideoPager
      opened={opened}
      generation={generation}
      list={list}
      own={shown}
      renderEnd={renderEnd}
      onClose={onClose}
    />
  );
}
