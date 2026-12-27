import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { isHidden } from '../../lib/climb-videos/gone-videos';
import { isOnServer, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { useIsMetered } from '../../lib/connectivity/metered';
import { climbVideoPlayback, climbVideoPlaybacks } from '../../lib/video-post/climb-video-requests';
import { FROM_THE_START } from '../video-compare/compare-deck';
import { batchLinks } from './link-batches';
import type { VideoToWatch } from './open-video';
import { PagedVideo, type SeenVideo } from './PagedVideo';
import { PagerList, type PagerListHandle } from './PagerList';
import { limitsFor } from './read-limits';
import { FIRST_SLOW, SlowSpeedContext } from './slow-speed';
import { hear, secondPlayer, settle, startAt, turnTo, type VideoNews } from './turns';
import { useSwipeWait } from './use-swipe-wait';
import { useMoreInTime, type LiveList } from './use-video-list';

/** The last page, after the videos. */
const END = 'end';
type Page = ShownVideo | typeof END;
const keyOf = (page: Page) => (page === END ? END : page.id);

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
 * player, the sound, the slow speed they like, and what every video they have seen was like when they left it.
 */
export function VideoPager({ opened, generation, list, renderEnd, onClose }: VideoPagerProps) {
  const { videos, rest } = list;
  const [told, setTurn] = useState(() =>
    startAt(
      Math.max(
        0,
        videos.findIndex(({ id }) => id === opened.video.id),
      ),
    ),
  );
  const { active } = told;
  const [hasTurned, setHasTurned] = useState(false);
  const isMetered = useIsMetered();
  // Once here, and not on every page.
  const offersClimbLater = useClimbLaterStatus() === 'ready';
  const hasEnd = renderEnd !== null;
  const pages = useMemo<readonly Page[]>(() => (hasEnd ? [...videos, END] : videos), [hasEnd, videos]);
  const gone = useGoneVideos();
  // An admin has to see what was reported, also by themselves.
  const isAway = (video: ShownVideo) => !opened.review && isHidden(gone, video);
  const next = videos.at(active + 1);
  const canLoadNext = next !== undefined && (next.post !== null || isOnServer(next)) && !isAway(next);
  const turn = settle(told, canLoadNext);
  if (turn !== told) {
    setTurn(turn);
  }
  const second = secondPlayer(turn);
  const now = { turn, videos, gone, isMetered };
  const latest = useRef(now);
  latest.current = now;
  const swipe = useSwipeWait();
  const onActive = useCallback(
    (index: number) => {
      const { turn: last, videos: known, isMetered: isCostly } = latest.current;
      if (index === last.active) {
        return;
      }
      const isNext = index === last.active + 1 && index < known.length;
      swipe.turned(index, isNext ? { isLoaded: last.ahead === 'loaded', isMetered: isCostly } : null);
      // The list can report the same page again before anything is drawn.
      latest.current = { ...latest.current, turn: turnTo(last, index) };
      setTurn((before) => turnTo(before, index));
      setHasTurned(true);
    },
    [swipe],
  );
  const onNews = useCallback(
    (index: number, news: VideoNews) => {
      swipe.hear(index, news);
      setTurn((last) => hear(last, index, news));
    },
    [swipe],
  );
  const pager = useRef<PagerListHandle>(null);
  const onTurn = useCallback((by: 1 | -1) => pager.current?.goTo(latest.current.turn.active + by), []);

  useMoreInTime(list, active);

  const [isSoundOn, setSoundOn] = useState(false);
  const sound = useMemo(() => ({ isOn: isSoundOn, onToggle: () => setSoundOn((isOn) => !isOn) }), [isSoundOn]);
  const lastSlow = useRef(FIRST_SLOW);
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
  // The one place that knows where links come from.
  const [askForLinks] = useState(
    () =>
      opened.review?.askForLinks ??
      batchLinks({
        one: climbVideoPlayback,
        many: climbVideoPlaybacks,
        after: (id) => {
          const { videos: known, gone: hidden } = latest.current;
          const index = known.findIndex((video) => video.id === id);
          return known
            .slice(index + 1)
            .filter((video) => isOnServer(video) && video.post === null && !isHidden(hidden, video))
            .map((video) => video.id);
        },
      }),
  );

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
        why={list.whyOf?.(page) ?? null}
        isActive={index === active}
        limits={
          index === active || index === second
            ? limitsFor({ isActive: index === active, isStalled: turn.isStalled, isMetered })
            : null
        }
        isNext={index === second && index !== turn.before}
        onNews={onNews}
        hasTurned={hasTurned}
        next={nextOf(index)}
        hasPrevious={index > 0}
        onTurn={onTurn}
        sound={sound}
        offersClimbLater={offersClimbLater}
        seen={seenOf(page)}
        isHidden={isAway(page)}
        askForLinks={askForLinks}
        onBusy={setBusy}
        onClose={onClose}
      />
    );
  return (
    <SlowSpeedContext value={lastSlow}>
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
    </SlowSpeedContext>
  );
}
