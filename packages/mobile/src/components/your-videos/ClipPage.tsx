import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type Ref,
} from 'react';
import type { VideoNews } from '../video-player/turns';
import { limitsFor } from '../video-player/read-limits';
import { VideoPage } from '../video-player/VideoPage';
import type { ReadPlace, WatchPlace } from '../video-player/WatchPlayer';

export type ClipPageHandle = {
  /** The moment they are looking at, in seconds from the start of the part that plays. */
  at: () => number;
};

type ClipPageProps = Pick<
  ComponentProps<typeof VideoPage>,
  'page' | 'watchable' | 'notice' | 'seconds' | 'isActive' | 'turns'
> & {
  ref?: Ref<ClipPageHandle>;
  /** Where it starts each time that it comes in front. Another `key` starts it over. */
  start: WatchPlace;
  /** Something else has the screen. The video stops, and stands where it was after that. */
  isCovered: boolean;
  /** Where they were when the page goes to the back, starts over or closes. */
  onLeave?: (seconds: number) => void;
  onNews?: (news: VideoNews) => void;
};

// A file on this phone costs nothing to read, and nobody counts who watches it.
const LIMITS = limitsFor({ isActive: true, isStalled: false, isMetered: false });
const NOBODY = { hear: () => {}, replay: () => {} };
const quiet = () => {};

/** A climber's own video that isn't saved yet, on the page of the posted ones. Only the page in front has a player. */
export function ClipPage({ ref, start, isCovered, onLeave, onNews = quiet, ...video }: ClipPageProps) {
  const { notice, isActive } = video;
  const [first] = useState(start);
  const place = useRef<ReadPlace>(() => first);
  const latest = useRef({ start, onLeave });
  latest.current = { start, onLeave };
  // A layout effect, to come before the player that asks for it.
  useLayoutEffect(() => {
    if (isActive) {
      const { start: now, onLeave: leave } = latest.current;
      place.current = () => now;
      return () => leave?.(place.current().opening.at);
    }
  }, [isActive]);
  useEffect(() => {
    if (isCovered && isActive) {
      const { opening } = place.current();
      place.current = () => ({ opening, runs: false });
    }
  }, [isCovered, isActive]);
  useImperativeHandle(ref, () => ({ at: () => place.current().opening.at }), []);
  return (
    <VideoPage
      {...video}
      isNext={false}
      limits={LIMITS}
      onNews={onNews}
      place={place}
      look={NOBODY}
      hasControls={notice === null || notice === 'loading'}
    />
  );
}
