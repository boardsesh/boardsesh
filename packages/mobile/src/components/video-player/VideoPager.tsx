import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { climbVideoPlayback } from '../../lib/video-post/climb-video-requests';
import { FROM_THE_START } from '../video-compare/compare-deck';
import type { VideoToWatch } from './open-video';
import { PagedVideo } from './PagedVideo';
import { PagerList, type PagerListHandle } from './PagerList';
import type { LiveList } from './use-video-list';
import type { ReadPlace } from './WatchPlayer';

/** The last page, after the videos. */
const END = 'end';
type Page = ShownVideo | typeof END;
const keyOf = (page: Page) => (page === END ? END : page.id);

/** The page in front, and the one before that. */
type Turn = { active: number; before: number | null };
/** No more than two players at any time. The page they came from keeps its own, so going back is at once. */
const mayPlay = ({ active, before }: Turn, index: number) => index === active || index === before;

/** The next page of the list is asked for with this many videos to go. */
const NEAR_THE_END = 2;

type EndTurns = { isActive: boolean; onPrevious: () => void; onClose: () => void };

type VideoPagerProps = {
  opened: VideoToWatch;
  /** The account that opened it. */
  generation: number;
  list: LiveList;
  /** Null for a video on its own: there is nothing after it. */
  renderEnd: ((page: EndTurns) => ReactNode) | null;
  onClose: () => void;
};

/**
 * One video under the other, and a last page. What outlives a page is in here: which one is in front, who has a
 * player, the sound, and where they are in every video they have seen.
 */
export function VideoPager({ opened, generation, list, renderEnd, onClose }: VideoPagerProps) {
  const { videos, rest, loadMore } = list;
  const [turn, setTurn] = useState<Turn>(() => ({
    active: Math.max(
      0,
      videos.findIndex(({ id }) => id === opened.video.id),
    ),
    before: null,
  }));
  const { active, before } = turn;
  const hasTurned = before !== null;
  const hasEnd = renderEnd !== null;
  const pages = useMemo<readonly Page[]>(() => (hasEnd ? [...videos, END] : videos), [hasEnd, videos]);
  const onActive = useCallback(
    (index: number) => setTurn((last) => (last.active === index ? last : { active: index, before: last.active })),
    [],
  );
  const pager = useRef<PagerListHandle>(null);
  const latest = useRef(active);
  latest.current = active;
  const onTurn = useCallback((by: 1 | -1) => pager.current?.goTo(latest.current + by), []);

  const isNearTheEnd = active >= videos.length - NEAR_THE_END;
  // One page at a time: `loadMore` is null until that one is in, and the end is further away by then.
  useEffect(() => {
    if (isNearTheEnd) {
      loadMore?.();
    }
  }, [isNearTheEnd, loadMore]);

  const [isSoundOn, setSoundOn] = useState(false);
  const sound = useMemo(() => ({ isOn: isSoundOn, onToggle: () => setSoundOn((isOn) => !isOn) }), [isSoundOn]);
  const [isBusy, setBusy] = useState(false);
  const places = useRef(new Map<string, RefObject<ReadPlace>>());
  const placeOf = useCallback((id: string) => {
    const known = places.current.get(id);
    const place = known ?? { current: () => ({ opening: FROM_THE_START, runs: true }) };
    places.current.set(id, place);
    return place;
  }, []);
  // The one place that knows where links come from, so asking for several at once starts here.
  const askForLinks = opened.review?.askForLinks ?? climbVideoPlayback;

  const total = rest === 'all' ? videos.length : null;
  const last = pages.length - 1;
  const renderPage = (page: Page, index: number) =>
    page === END ? (
      renderEnd?.({ isActive: index === active, onPrevious: () => onTurn(-1), onClose })
    ) : (
      <PagedVideo
        shown={page}
        opened={opened}
        generation={generation}
        number={index + 1}
        total={total}
        isActive={index === active}
        mayPlay={mayPlay(turn, index)}
        hasTurned={hasTurned}
        hasNext={index < last}
        hasPrevious={index > 0}
        onTurn={onTurn}
        sound={sound}
        place={placeOf(page.id)}
        askForLinks={askForLinks}
        onBusy={setBusy}
        onClose={onClose}
      />
    );
  return (
    <PagerList
      ref={pager}
      pages={pages}
      keyOf={keyOf}
      renderPage={renderPage}
      active={active}
      onActive={onActive}
      isLocked={isBusy}
      onPullDown={onClose}
    />
  );
}
