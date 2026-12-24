import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { Easing, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import type { VideoPlayer } from 'expo-video';
import { SIDES, type Side, type SideTimes, type Timeline } from '@boardsesh/video-compare';
import { CompareDeck, OPENING_VIEW, type DeckView } from './compare-deck';

/** How often each player reports, which bounds how far one can run past a move. */
const REPORT_SECONDS = 0.05;
/** Carries a value to its next report without steps. */
export const GLIDE = { duration: REPORT_SECONDS * 1000, easing: Easing.linear };

/** What the scrubber and the transport need, whether there are two players or one. */
export type Playback = {
  deck: CompareDeck;
  timeline: Timeline;
  view: DeckView;
  ready: boolean;
  /** This phone can't play a video, or not next to the other one. */
  failed: boolean;
  playhead: SharedValue<number>;
};

export type DeckPlayers = Partial<Record<Side, VideoPlayer>>;

export function preparePlayer(player: VideoPlayer) {
  player.muted = true;
  // Watching beta never stops the climber's music.
  player.audioMixingMode = 'mixWithOthers';
  player.timeUpdateEventInterval = REPORT_SECONDS;
}

/** A deck that hears everything its players report. `onClock` has to be stable. */
export function useDeck(players: DeckPlayers, onClock?: (playhead: number, steady: boolean) => void) {
  const [readyDeck, setReadyDeck] = useState<CompareDeck | null>(null);
  const [failed, setFailed] = useState(false);
  // The players know better than the photo library where a file ends.
  const [measured, setMeasured] = useState<Partial<SideTimes>>({});
  const [view, setView] = useState(OPENING_VIEW);
  const playhead = useSharedValue(0);

  const deck = useMemo(
    () =>
      new CompareDeck(players, {
        onView: setView,
        onClock: (now, steady) => {
          playhead.value = steady ? withTiming(now, GLIDE) : now;
          onClock?.(now, steady);
        },
      }),
    [players, playhead, onClock],
  );

  useEffect(() => {
    const used = SIDES.flatMap((side) => {
      const player = players[side];
      return player ? [{ side, player }] : [];
    });
    const check = () => {
      setFailed(used.some(({ player }) => player.status === 'error'));
      if (used.every(({ player }) => player.status === 'readyToPlay' && player.duration > 0)) {
        setMeasured((known) =>
          used.every(({ side, player }) => known[side] === player.duration)
            ? known
            : { ...known, ...Object.fromEntries(used.map(({ side, player }) => [side, player.duration])) },
        );
        setReadyDeck(deck);
      }
    };
    const listeners = used.flatMap(({ side, player }) => {
      const report = (at: number) => {
        // Android reports a seek as done before the frame has loaded.
        if (player.status === 'readyToPlay') {
          deck.send({ type: 'time', side, at });
        }
      };
      return [
        player.addListener('statusChange', () => {
          check();
          report(player.currentTime);
        }),
        player.addListener('timeUpdate', ({ currentTime }) => report(currentTime)),
        player.addListener('playToEnd', () => deck.send({ type: 'finished', side })),
      ];
    });
    // The system stops the players in the background. Without this the clock would think they are still going.
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        deck.pause();
      }
    });
    check();
    return () => {
      listeners.forEach((listener) => listener.remove());
      appState.remove();
      deck.dispose();
    };
  }, [players, deck]);

  return { deck, view, ready: readyDeck === deck, failed, measured, playhead };
}
