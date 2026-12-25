import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AppState } from 'react-native';
import type { VideoPlayer } from 'expo-video';
import type { LinedUpMove } from '@boardsesh/video-compare';
import type { Opening } from '../video-compare/compare-deck';
import { PlainVideo } from '../video-compare/PlainVideo';
import type { Playback } from '../video-compare/use-deck';
import { useOnePlayer } from '../video-compare/use-one-player';
import type { WatchLook } from '../../lib/video-watches/watch-look';
import { limitReading, limitSize, ROOM_SECONDS, type ReadLimits } from './read-limits';
import type { VideoNews } from './turns';
import type { UnderFinger } from './use-study';
import type { Watchable } from './use-watch-source';

const NO_MOVES: readonly LinedUpMove[] = [];
/** A player that catches its breath for less than this needs no spinner. */
const PATIENCE_MS = 400;

/** Where they are in the video, and whether it plays. */
export type WatchPlace = { opening: Opening; runs: boolean };
/**
 * Asks the player there is, or what the last one said. A function, because the next player is made
 * before the last one is gone, and has to start where that one is by then.
 */
export type ReadPlace = () => WatchPlace;

function useIsLoading(player: VideoPlayer): boolean {
  const [isLoading, setLoading] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listener = player.addListener('statusChange', ({ status }) => {
      clearTimeout(timer);
      if (status === 'loading') {
        timer = setTimeout(() => setLoading(true), PATIENCE_MS);
      } else {
        setLoading(false);
      }
    });
    return () => {
      clearTimeout(timer);
      listener.remove();
    };
  }, [player]);
  return isLoading;
}

/**
 * Tells once when the video in front has read far enough ahead, or up to its end. From its own reports, because
 * asking a player how far it is would wait for it. Android reports all the time. An iPhone only does while the video
 * moves, so there one that is paused says nothing.
 */
function useRoom(player: VideoPlayer, isActive: boolean, seconds: number, onNews: (news: VideoNews) => void) {
  const end = useRef(seconds);
  end.current = seconds;
  useEffect(() => {
    if (!isActive) {
      return;
    }
    const listener = player.addListener('timeUpdate', ({ currentTime, bufferedPosition }) => {
      // Without a length there is no end yet. And a length can be a little more than what there is to read.
      const isAtEnd = end.current > 0 && bufferedPosition >= end.current - 0.5;
      if (isAtEnd || bufferedPosition - currentTime >= ROOM_SECONDS) {
        listener.remove();
        onNews('room');
      }
    });
    return () => listener.remove();
  }, [player, isActive, onNews]);
}

/** What the page around a video needs to know about it. */
export type LiveVideo = {
  playback: Playback;
  isLoading: boolean;
  /** The still can go. */
  isShown: boolean;
};

type WatchPlayerProps = {
  watchable: Watchable;
  /** The one in front of them. Another one waits, silent and where it was. */
  isActive: boolean;
  /** For a stream. A file on this phone costs nothing to read. */
  limits: ReadLimits;
  onNews: (news: VideoNews) => void;
  isSoundOn: boolean;
  /** Where to start, and where they are from then on. */
  place: RefObject<ReadPlace>;
  finger: RefObject<UnderFinger | null>;
  /** What they see of it, for their watch history. Always the same one. */
  look: Pick<WatchLook, 'hear' | 'replay'>;
  /** Null once this player is gone. `place` has the last word from it by then. Has to be stable. */
  onLive: (video: LiveVideo | null) => void;
  /** The system took the video away. Mount this again to go on from `place`. */
  onLost: () => void;
};

/**
 * The picture of one hosted video, and the player behind it. It starts by itself, because they tapped a
 * video to get here, and starts over at the end. The page around it stays while players come and go.
 */
export function WatchPlayer({
  watchable,
  isActive,
  limits,
  onNews,
  isSoundOn,
  place,
  finger,
  look,
  onLive,
  onLost,
}: WatchPlayerProps) {
  const { source, seconds, kept, onBroke } = watchable;
  const [{ opening, runs: startsRunning }] = useState(() => place.current());
  const { player, deck, timeline, view, ready, failed, lost, playhead } = useOnePlayer(
    'a',
    source,
    { a: seconds, b: 0 },
    NO_MOVES,
    opening,
    kept,
    look.hear,
    (made) => kept || limitSize(made, limits),
  );
  const isStream = kept === null;
  const isLimited = useRef(false);
  useEffect(() => {
    if (isStream && (isLimited.current || limits.seconds !== null)) {
      isLimited.current = true;
      limitReading(player, limits);
    }
  }, [player, isStream, limits]);

  const runs = useRef(startsRunning);
  // After the deck has loaded, which leaves it standing still. That is once more when the player finds
  // another length than we were told.
  useEffect(() => {
    if (!ready) {
      return;
    }
    if (!isActive) {
      // A finger can still be on the line, or on the video. It has nothing to do with it any more, or letting go
      // would start a video out of sight.
      const held = finger.current;
      finger.current = null;
      deck.pause();
      if (held) {
        runs.current = held.ran;
        deck.setRate(held.rate);
      }
    } else if (runs.current && AppState.currentState === 'active') {
      deck.playOn();
    }
  }, [ready, isActive, deck, timeline, finger]);
  useEffect(() => {
    // What a page out of sight does is not what they chose.
    if (ready && isActive) {
      runs.current = view.phase !== 'paused';
    }
  }, [ready, isActive, view.phase]);
  useEffect(() => {
    if (view.phase === 'ended' && isActive) {
      look.replay(deck.playhead);
      deck.toggle();
    }
  }, [view.phase, isActive, deck, look]);

  // A layout effect, because the deck forgets where it was in an ordinary one.
  useLayoutEffect(() => {
    const read = () => {
      const held = finger.current;
      const opening = { ...(lost ?? deck.place), rate: held?.rate ?? deck.rate };
      return { opening, runs: held?.ran ?? runs.current };
    };
    place.current = read;
    return () => {
      const last = read();
      place.current = () => last;
    };
  }, [deck, lost, place, finger]);
  useEffect(() => {
    if (lost) {
      onLost();
    }
  }, [lost, onLost]);

  const hasPlayed = useRef(false);
  useEffect(() => {
    if (failed) {
      onNews('failed');
      onBroke(hasPlayed.current);
    } else if (ready) {
      hasPlayed.current = true;
    }
  }, [failed, ready, onBroke, onNews]);

  const isHeard = isSoundOn && isActive;
  useEffect(() => {
    player.muted = !isHeard;
    // With the sound off their music goes on as it was. With it on, it only steps back a little.
    player.audioMixingMode = isHeard ? 'duckOthers' : 'mixWithOthers';
  }, [player, isHeard]);

  const [isDrawn, setDrawn] = useState(false);
  const draw = useCallback(() => setDrawn(true), []);
  const isLoading = useIsLoading(player);
  useRoom(player, isActive, (kept?.start ?? 0) + timeline.total, onNews);
  useEffect(() => {
    if (ready) {
      onNews('loaded');
    }
    // Again in front, for the pager only remembers it of that page.
  }, [ready, isActive, onNews]);
  useEffect(() => {
    if (isActive) {
      onNews(isLoading ? 'stalls' : 'flows');
      const listener = player.addListener('playingChange', ({ isPlaying }) => isPlaying && onNews('plays'));
      return () => listener.remove();
    }
  }, [player, isActive, isLoading, onNews]);
  useEffect(() => () => onNews('lost'), [onNews]);
  const isShown = ready && (isDrawn || view.phase === 'running');
  const video = useMemo(
    () => ({ playback: { deck, timeline, view, ready, failed, lost, playhead }, isLoading, isShown }),
    [deck, timeline, view, ready, failed, lost, playhead, isLoading, isShown],
  );
  // Before anything is painted, or the bar would blink from one player to the next. After `place` is told.
  useLayoutEffect(() => onLive(video), [onLive, video]);
  useLayoutEffect(() => () => onLive(null), [onLive]);
  return <PlainVideo player={player} onFirstFrameRender={draw} />;
}
