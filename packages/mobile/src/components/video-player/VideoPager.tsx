import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { isHidden } from '../../lib/climb-videos/gone-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { climbVideoPlayback } from '../../lib/video-post/climb-video-requests';
import { FROM_THE_START } from '../video-compare/compare-deck';
import type { VideoToWatch } from './open-video';
import { PagedVideo, type SeenVideo } from './PagedVideo';
import { PagerList, type PagerListHandle } from './PagerList';
import { useMoreInTime, type LiveList } from './use-video-list';

/** The last page, after the videos. */
const END = 'end';
type Page = ShownVideo | typeof END;
const keyOf = (page: Page) => (page === END ? END : page.id);

/** The page in front, and the one before that. */
type Turn = { active: number; before: number | null };
/** No more than two players at any time. The page they came from keeps its own, so going back is at once. */
const mayPlay = ({ active, before }: Turn, index: number) => index === active || index === before;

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
 * player, the sound, and what every video they have seen was like when they left it.
 */
export function VideoPager({ opened, generation, list, renderEnd, onClose }: VideoPagerProps) {
  const { videos, rest } = list;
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

  useMoreInTime(list, active);
  const gone = useGoneVideos();

  const [isSoundOn, setSoundOn] = useState(false);
  const sound = useMemo(() => ({ isOn: isSoundOn, onToggle: () => setSoundOn((isOn) => !isOn) }), [isSoundOn]);
  const [isBusy, setBusy] = useState(false);
  const seen = useRef(new Map<string, SeenVideo>());
  const seenOf = useCallback((video: ShownVideo) => {
    const known = seen.current.get(video.id);
    const now = known ?? {
      place: { current: () => ({ opening: FROM_THE_START, runs: true }) },
      video: { current: video },
    };
    seen.current.set(video.id, now);
    return now;
  }, []);
  // The one place that knows where links come from, so asking for several at once starts here.
  const askForLinks = opened.review?.askForLinks ?? climbVideoPlayback;

  const total = rest === 'all' ? videos.length : null;
  const nextOf = (index: number) => {
    if (index < videos.length - 1) {
      return 'video';
    }
    return hasEnd ? 'end' : null;
  };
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
        next={nextOf(index)}
        hasPrevious={index > 0}
        onTurn={onTurn}
        sound={sound}
        seen={seenOf(page)}
        // An admin has to see what was reported, also by themselves.
        isHidden={!opened.review && isHidden(gone, page)}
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
