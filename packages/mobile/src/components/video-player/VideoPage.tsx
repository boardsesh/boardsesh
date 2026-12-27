import { useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import type { WatchLook } from '../../lib/video-watches/watch-look';
import { useSetting } from '../../settings';
import { FeedPage, type PageParts } from './FeedPage';
import type { ReadLimits } from './read-limits';
import { SlowSpeedContext } from './slow-speed';
import type { VideoNews } from './turns';
import { useIdlePlayback } from './use-idle-playback';
import type { UnderFinger } from './use-study';
import type { Watchable } from './use-watch-source';
import { WatchPlayer, type LiveVideo, type ReadPlace } from './WatchPlayer';
import type { PageTurns, StageNotice } from './WatchStage';

/**
 * The player that may be there now. Another one is only made once the last one is gone, and only on the page in
 * front or the next one, so there are never more than the pager gives out: a phone can only do so many at once.
 */
export function useOneAfterAnother(wanted: string | null, isTheirTurn: boolean): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  const mayStart = wanted === null || isTheirTurn;
  useEffect(() => {
    if (!mayStart) {
      return;
    }
    // `useVideoPlayer` gives a player back in a microtask after its cleanup. This one is queued behind that.
    let isLatest = true;
    void Promise.resolve().then(() => {
      if (isLatest) {
        setCurrent(wanted);
      }
    });
    return () => {
      isLatest = false;
    };
  }, [mayStart, wanted]);
  return wanted === current ? current : null;
}

type VideoPageProps = {
  page: PageParts;
  /** Null for a video that is on its way, not to be had, or stopped under another screen. */
  watchable: Watchable | null;
  /** The one in front of them. */
  isActive: boolean;
  /** The one after that. It loads, and waits. */
  isNext: boolean;
  /** Null when it can't have a player. */
  limits: ReadLimits | null;
  onNews: (news: VideoNews) => void;
  turns?: PageTurns;
  /** What to say when there is nothing to watch. */
  notice: StageNotice | null;
  /** How long it is, until its player knows better. */
  seconds: number;
  /** Where they are in it. It outlives every player. */
  place: RefObject<ReadPlace>;
  look: Pick<WatchLook, 'hear' | 'replay'>;
  /** False when no video is going to come. */
  hasControls: boolean;
};

/**
 * One video on its page. Only the picture and its player come and go, with a new link, another screen on top
 * or a return from the background. The page stays, and with it an open menu, the place of a screen reader and
 * what the buttons say.
 */
export function VideoPage({
  page,
  watchable,
  isActive,
  isNext,
  limits,
  onNews,
  turns,
  notice,
  seconds,
  place,
  look,
  hasControls,
}: VideoPageProps) {
  const [live, setLive] = useState<LiveVideo | null>(null);
  const [resting, setResting] = useState(() => place.current().opening);
  const idle = useIdlePlayback(seconds, resting);
  const finger = useRef<UnderFinger | null>(null);
  const hear = useCallback(
    (video: LiveVideo | null) => {
      setLive(video);
      if (!video) {
        setResting(place.current().opening);
      }
    },
    [place],
  );
  const [visit, setVisit] = useState(0);
  const reopen = useCallback(() => setVisit((last) => last + 1), []);
  const player = useOneAfterAnother(watchable && `${watchable.key}-${visit}`, isActive || isNext);
  const lastSlow = useContext(SlowSpeedContext) ?? undefined;
  const [hasAllSpeeds] = useSetting('videoAllSpeeds');
  const [isHintSeen, setHintSeen] = useSetting('videoDragHintSeen');
  const onDragHintSeen = useCallback(() => setHintSeen(true), [setHintSeen]);
  const wait = live?.playback.ready && !live.isLoading ? null : 'loading';
  return (
    <FeedPage
      {...page}
      still={live?.isShown ? null : page.still}
      backdrop={page.still}
      hasAllSpeeds={hasAllSpeeds}
      onDragHintSeen={isHintSeen ? null : onDragHintSeen}
      lastSlow={lastSlow}
      notice={watchable ? wait : notice}
      playback={live?.playback ?? idle}
      finger={finger}
      hasControls={hasControls}
      isActive={isActive}
      turns={turns}
    >
      {watchable && limits && player !== null ? (
        <WatchPlayer
          key={player}
          watchable={watchable}
          isActive={isActive}
          limits={limits}
          onNews={onNews}
          isSoundOn={page.sound?.isOn === true}
          place={place}
          finger={finger}
          look={look}
          onLive={hear}
          onLost={reopen}
        />
      ) : null}
    </FeedPage>
  );
}
