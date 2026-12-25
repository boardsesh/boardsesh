import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AppState } from 'react-native';
import type { VideoPlayer } from 'expo-video';
import type { LinedUpMove } from '@boardsesh/video-compare';
import type { Opening } from '../video-compare/compare-deck';
import { PlainVideo } from '../video-compare/PlainVideo';
import { useOnePlayer } from '../video-compare/use-one-player';
import { FeedPage, type PageParts } from './FeedPage';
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

type WatchPlayerProps = {
  watchable: Watchable;
  page: PageParts;
  /** The one in front of them. Another one waits, silent and where it was. */
  isActive: boolean;
  /** Where to start, and where they are from then on. */
  place: RefObject<ReadPlace>;
  /** The system took the video away. Mount this again to go on from `place`. */
  onLost: () => void;
};

/**
 * One hosted video on its page. It starts by itself, because they tapped a video to get here, and starts over
 * at the end. Each one has a player and a speed of its own.
 */
export function WatchPlayer({ watchable, page, isActive, place, onLost }: WatchPlayerProps) {
  const { source, seconds, kept, onBroke } = watchable;
  const [{ opening, runs: startsRunning }] = useState(() => place.current());
  const {
    player,
    leave: _leave,
    ...playback
  } = useOnePlayer('a', source, { a: seconds, b: 0 }, NO_MOVES, opening, kept);
  const { deck, timeline, view, ready, failed, lost } = playback;

  const runs = useRef(startsRunning);
  // After the deck has loaded, which leaves it standing still. That is once more when the player finds
  // another length than we were told.
  useEffect(() => {
    if (!ready) {
      return;
    }
    if (!isActive) {
      deck.pause();
    } else if (runs.current && AppState.currentState === 'active') {
      deck.playOn();
    }
  }, [ready, isActive, deck, timeline]);
  useEffect(() => {
    // What a page out of sight does is not what they chose.
    if (ready && isActive) {
      runs.current = view.phase !== 'paused';
    }
  }, [ready, isActive, view.phase]);
  useEffect(() => {
    if (view.phase === 'ended' && isActive) {
      deck.toggle();
    }
  }, [view.phase, isActive, deck]);

  // A layout effect, because the deck forgets where it was in an ordinary one.
  useLayoutEffect(() => {
    const read = () => ({ opening: lost ?? deck.place, runs: runs.current });
    place.current = read;
    return () => {
      const last = read();
      place.current = () => last;
    };
  }, [deck, lost, place]);
  useEffect(() => {
    if (lost) {
      onLost();
    }
  }, [lost, onLost]);

  const hasPlayed = useRef(false);
  useEffect(() => {
    if (failed) {
      onBroke(hasPlayed.current);
    } else if (ready) {
      hasPlayed.current = true;
    }
  }, [failed, ready, onBroke]);

  const isOn = page.sound?.isOn === true;
  useEffect(() => {
    player.muted = !isOn;
    // With the sound off their music goes on as it was. With it on, it only steps back a little.
    player.audioMixingMode = isOn ? 'duckOthers' : 'mixWithOthers';
  }, [player, isOn]);

  const [isDrawn, setDrawn] = useState(false);
  const draw = useCallback(() => setDrawn(true), []);
  const isLoading = useIsLoading(player);
  const showsVideo = ready && (isDrawn || view.phase === 'running');
  return (
    <FeedPage
      {...page}
      still={showsVideo ? null : page.still}
      notice={ready && !isLoading ? null : 'loading'}
      playback={playback}
      hasControls
    >
      <PlainVideo player={player} onFirstFrameRender={draw} />
    </FeedPage>
  );
}
