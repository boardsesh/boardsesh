import { useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Attempt } from '../../lib/attempts/types';
import { isHidden } from '../../lib/climb-videos/gone-videos';
import { isOnServer, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { useIsMetered } from '../../lib/connectivity/metered';
import { climbVideoPlayback, climbVideoPlaybacks } from '../../lib/video-post/climb-video-requests';
import { FROM_THE_START } from '../video-compare/compare-deck';
import type { TransportSound } from '../video-compare/CompareTransport';
import { batchLinks } from './link-batches';
import type { VideoToWatch } from './open-video';
import { PagedVideo, type SeenVideo } from './PagedVideo';
import { paused, usePagerPlace } from './player-visit';
import { PagerList, type PagerListHandle } from './PagerList';
import { limitsFor, type ReadLimits } from './read-limits';
import { hear, secondPlayer, settle, startAt, turnTo, type VideoNews } from './turns';
import { useSwipeWait } from './use-swipe-wait';
import { useMoreInTime, type LiveList } from './use-video-list';
import type { ReadPlace } from './WatchPlayer';

/** The last page, after the videos. */
const END = 'end';
/** A private attempt that is saved on this phone. It has no post, and nothing on its page may act as if it had. */
type AttemptPage = { kind: 'attempt'; attempt: Attempt };
type Page = ShownVideo | AttemptPage | typeof END;
const isAttempt = (page: Page | undefined): page is AttemptPage => page !== undefined && page !== END && 'kind' in page;
const keyOf = (page: Page) => {
  if (page === END) {
    return END;
  }
  return isAttempt(page) ? `attempt-${page.attempt.id}` : page.id;
};
const pagesOf = (videos: readonly ShownVideo[], attempts: readonly Attempt[]): readonly Page[] => [
  ...videos,
  ...attempts.map((attempt) => ({ kind: 'attempt' as const, attempt })),
];
const NO_ATTEMPTS: readonly Attempt[] = [];

/** What the pager tells the page of an attempt. `PagedVideo` has the same words for the same things. */
export type AttemptTurn = {
  number: number;
  total: number | null;
  isActive: boolean;
  limits: ReadLimits | null;
  isNext: boolean;
  /** The same for every page. */
  sound: TransportSound;
  /** No other page has a player. */
  isAlone: boolean;
  onNews: (index: number, news: VideoNews) => void;
  hasTurned: boolean;
  next: 'video' | 'end' | null;
  hasPrevious: boolean;
  onTurn: (by: 1 | -1) => void;
  onBusy: (isBusy: boolean) => void;
};

/** The attempts after the videos. Whoever has them also draws them, so a player without any never loads that. */
export type PagedAttempts = {
  attempts: readonly Attempt[];
  render: (attempt: Attempt, place: RefObject<ReadPlace>, turn: AttemptTurn) => ReactNode;
};

export type EndTurns = { isActive: boolean; onPrevious: () => void; onClose: () => void };

type VideoPagerProps = {
  /** Null when there are only attempts. */
  opened: VideoToWatch | null;
  /** The account that opened it. */
  generation: number;
  list: LiveList;
  saved?: PagedAttempts;
  /** Null for a video on its own: there is nothing after it. */
  renderEnd: ((page: EndTurns) => ReactNode) | null;
  onClose: () => void;
};

/**
 * One video under the other, and a last page. What outlives a page is in here: which one is in front, who has a
 * player, the sound, and what every video they have seen was like when they left it.
 */
export function VideoPager({ opened, generation, list, saved, renderEnd, onClose }: VideoPagerProps) {
  const { videos, rest } = list;
  const attempts = saved?.attempts ?? NO_ATTEMPTS;
  const back = usePagerPlace(() => {
    const page = pages.at(active) ?? END;
    const video = page === END || isAttempt(page) ? undefined : page;
    const known = new Map(seen.current);
    const spots = new Map(places.current);
    if (video) {
      const { place, video: last } = seenOf(video);
      known.set(video.id, { place: paused(place), video: last });
    } else if (isAttempt(page)) {
      spots.set(page.attempt.id, paused(placeOf(page.attempt)));
    }
    return { place: { page: keyOf(page), isSoundOn, seen: known, places: spots }, videos, video, feed: list.feed };
  });
  const [told, setTurn] = useState(() => {
    const first = back?.page ?? opened?.video.id;
    return startAt(
      Math.max(
        0,
        pagesOf(videos, attempts).findIndex((page) => keyOf(page) === first),
      ),
    );
  });
  const { active } = told;
  const [hasTurned, setHasTurned] = useState(false);
  const isMetered = useIsMetered();
  // Once here, and not on every page.
  const offersClimbLater = useClimbLaterStatus() === 'ready';
  const hasEnd = renderEnd !== null;
  const pages = useMemo<readonly Page[]>(
    () => [...pagesOf(videos, attempts), ...(hasEnd ? ([END] as const) : [])],
    [hasEnd, videos, attempts],
  );
  const gone = useGoneVideos();
  // An admin has to see what was reported, also by themselves.
  const isAway = (video: ShownVideo) => !opened?.review && isHidden(gone, video);
  const canLoad = (page: Page | undefined) => {
    if (page === undefined || page === END) {
      return false;
    }
    // Its own page sees to it that nothing is fetched before they are there.
    return isAttempt(page) || ((page.post !== null || isOnServer(page)) && !isAway(page));
  };
  const canLoadNext = canLoad(pages.at(active + 1));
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

  const [isSoundOn, setSoundOn] = useState(back?.isSoundOn ?? false);
  const sound = useMemo(() => ({ isOn: isSoundOn, onToggle: () => setSoundOn((isOn) => !isOn) }), [isSoundOn]);
  const [isBusy, setBusy] = useState(false);
  const seen = useRef(new Map<string, SeenVideo>(back?.seen));
  const places = useRef(new Map<string, RefObject<ReadPlace>>(back?.places));
  const placeOf = useCallback(({ id }: Attempt) => {
    const place = places.current.get(id) ?? { current: () => ({ opening: FROM_THE_START, runs: true }) };
    places.current.set(id, place);
    return place;
  }, []);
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
      opened?.review?.askForLinks ??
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

  const count = videos.length + attempts.length;
  const total = rest === 'all' ? count : null;
  const nextOf = (index: number) => {
    if (index < count - 1) {
      return 'video';
    }
    return hasEnd ? 'end' : null;
  };
  const renderPage = (page: Page, index: number) => {
    const isActive = index === active;
    if (page === END) {
      return renderEnd?.({ isActive, onPrevious: () => onTurn(-1), onClose });
    }
    const shared = {
      number: index + 1,
      total,
      isActive,
      limits: isActive || index === second ? limitsFor({ isActive, isStalled: turn.isStalled, isMetered }) : null,
      isNext: index === second && index !== turn.before,
      onNews,
      hasTurned,
      next: nextOf(index),
      hasPrevious: index > 0,
      onTurn,
      onBusy: setBusy,
    } as const;
    if (isAttempt(page)) {
      const { attempt } = page;
      return saved?.render(attempt, placeOf(attempt), { ...shared, sound, isAlone: second === null });
    }
    return opened ? (
      <PagedVideo
        {...shared}
        shown={page}
        opened={opened}
        generation={generation}
        why={list.whyOf?.(page) ?? null}
        sound={sound}
        offersClimbLater={offersClimbLater}
        seen={seenOf(page)}
        isHidden={isAway(page)}
        askForLinks={askForLinks}
        onClose={onClose}
      />
    ) : null;
  };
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
