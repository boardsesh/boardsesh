import { createContext, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { StartedFeed } from '../../lib/climb-videos/feed-pages';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { OwnToWatch, VideoToWatch } from './open-video';
import type { SeenVideo } from './PagedVideo';
import type { ReadPlace } from './WatchPlayer';

/** Where they were in the pager, for a player that opens again. */
export type PagerPlace = {
  /** The page in front, by its key in the pager. */
  page: string;
  isSoundOn: boolean;
  /** The slow speed they picked last. */
  slowSpeed: number;
  seen: ReadonlyMap<string, SeenVideo>;
  /** The same for attempts, by the id of the attempt. */
  places: ReadonlyMap<string, RefObject<ReadPlace>>;
};

export type PagerNow = {
  place: PagerPlace;
  /** Everything there is to swipe through by now. */
  videos: readonly ShownVideo[];
  /** The one in front. Undefined for an attempt. */
  video: ShownVideo | undefined;
  /** How far the feed is by now. Only in the feed. */
  feed: StartedFeed | undefined;
};

/** One time that the player is open, between the screen, which knows what was opened, and the pager and its pages. */
export type PlayerVisit = {
  toWatch: VideoToWatch | OwnToWatch | null;
  /** The pager's answer to where they are. Null without one. */
  pager: RefObject<(() => PagerNow) | null>;
};

export const PlayerVisitContext = createContext<PlayerVisit>({ toWatch: null, pager: { current: null } });

/** For the pager: says where it is whenever a page asks. Gives back where to start, after the climb of a video. */
export function usePagerPlace(read: () => PagerNow): PagerPlace | undefined {
  const { toWatch, pager } = useContext(PlayerVisitContext);
  const latest = useRef(read);
  latest.current = read;
  useLayoutEffect(() => {
    const now = () => latest.current();
    pager.current = now;
    return () => {
      if (pager.current === now) {
        pager.current = null;
      }
    };
  }, [pager]);
  return toWatch?.startsAt;
}

/**
 * Whether the player was in front since this page was there. A page that comes up under the climb's drawer, in place of
 * the video that was there, was never left, so it plays once the drawer is off and doesn't stand still.
 */
export function useHasBeenInFront(isFocused: boolean): boolean {
  const [hasBeen, setHasBeen] = useState(isFocused);
  if (isFocused && !hasBeen) {
    setHasBeen(true);
  }
  return hasBeen || isFocused;
}

/** The place in a video, standing still. A copy: the player that goes has the last word on its own. */
export function paused(place: RefObject<ReadPlace>): RefObject<ReadPlace> {
  const { opening } = place.current();
  return { current: () => ({ opening, runs: false }) };
}

const goOn = (push: () => void) => push();

/**
 * What to open to be back where they are now: the same video of the same list, as long as that list is by now, and
 * paused. `isClimbGone`: the drawer that the video was opened from goes on to another climb and closes with it.
 */
export function watchAgain(
  { toWatch, pager }: PlayerVisit,
  { isClimbGone }: { isClimbGone: boolean },
): VideoToWatch | OwnToWatch | null {
  const now = pager.current?.();
  if (!toWatch || !now) {
    return null;
  }
  const { place: startsAt, videos, video, feed } = now;
  const leaveClimb = isClimbGone && toWatch.leaveClimb ? goOn : toWatch.leaveClimb;
  if ('own' in toWatch) {
    // The list itself lives on, with what came in and the way to more.
    return { ...toWatch, leaveClimb, startsAt };
  }
  const { list } = toWatch;
  return {
    ...toWatch,
    video: video ?? toWatch.video,
    list: list && { videos, from: list.from.kind === 'feed' && feed ? { kind: 'feed', feed } : list.from },
    leaveClimb,
    startsAt,
    // Not again with its comments up, or on why it was taken down.
    whyFirst: undefined,
    commentsAt: undefined,
    // What Post says stays. The file they picked was given back when the player closed.
    justPosted: toWatch.justPosted && { original: null },
  };
}
