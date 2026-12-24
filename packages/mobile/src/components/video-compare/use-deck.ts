import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { Easing, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import type { VideoPlayer } from 'expo-video';
import { SIDES, type Side, type SideTimes, type Timeline } from '@boardsesh/video-compare';
import { CompareDeck, OPENING_VIEW, type DeckView, type Opening } from './compare-deck';

/** How often each player reports, which bounds how far one can run past a move. */
const REPORT_SECONDS = 0.05;
/** Carries a value to its next report without steps. */
export const GLIDE = { duration: REPORT_SECONDS * 1000, easing: Easing.linear };

/** Back from the background, errors count as the system's doing for this long. */
const RETURN_MS = 1000;
/** A player that stands still this long without being told to was stopped by the system. */
const STOPPED_MS = 1000;

/** What the scrubber and the transport need, whether there are two players or one. */
export type Playback = {
  deck: CompareDeck;
  timeline: Timeline;
  view: DeckView;
  ready: boolean;
  /** This phone can't play a video, or not next to the other one. */
  failed: boolean;
  /** Set when the system took the videos away in the background: where to go on with new players. */
  lost: Opening | null;
  playhead: SharedValue<number>;
};

export type DeckPlayers = Partial<Record<Side, VideoPlayer>>;

export function preparePlayer(player: VideoPlayer) {
  player.muted = true;
  // Watching beta never stops the climber's music.
  player.audioMixingMode = 'mixWithOthers';
  player.timeUpdateEventInterval = REPORT_SECONDS;
}

/** A deck that hears everything its players report. `opening` and `onClock` have to be stable. */
export function useDeck(players: DeckPlayers, opening: Opening, onClock?: (playhead: number, steady: boolean) => void) {
  const [readyDeck, setReadyDeck] = useState<CompareDeck | null>(null);
  const [failed, setFailed] = useState(false);
  const [lost, setLost] = useState<Opening | null>(null);
  // The players know better than the photo library where a file ends.
  const [measured, setMeasured] = useState<Partial<SideTimes>>({});
  const [view, setView] = useState(OPENING_VIEW);
  const playhead = useSharedValue(0);

  const deck = useMemo(
    () =>
      new CompareDeck(
        players,
        {
          onView: setView,
          onClock: (now, steady) => {
            playhead.value = steady ? withTiming(now, GLIDE) : now;
            onClock?.(now, steady);
          },
        },
        opening,
      ),
    [players, opening, playhead, onClock],
  );

  useEffect(() => {
    const used = SIDES.flatMap((side) => {
      const player = players[side];
      return player ? [{ side, player }] : [];
    });
    // From the events, because iOS sends one before the player itself has the new status.
    const statuses = new Map(used.map(({ side, player }) => [side, player.status]));
    const timers = new Map<Side | 'return', ReturnType<typeof setTimeout>>();
    /** Set while the app is away, and just after. */
    let leftAt: Opening | null = null;
    let dropped = false;

    const check = () => {
      if ([...statuses.values()].includes('error')) {
        dropped = leftAt !== null;
        setFailed(!dropped);
        return;
      }
      setFailed(false);
      if (used.every(({ side, player }) => statuses.get(side) === 'readyToPlay' && player.duration > 0)) {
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
        if (statuses.get(side) === 'readyToPlay') {
          deck.send({ type: 'time', side, at });
        }
      };
      return [
        player.addListener('statusChange', ({ status }) => {
          statuses.set(side, status);
          check();
          report(player.currentTime);
        }),
        // The length can come after the status.
        player.addListener('sourceLoad', check),
        player.addListener('timeUpdate', ({ currentTime }) => report(currentTime)),
        player.addListener('playToEnd', () => deck.send({ type: 'finished', side })),
        // Headphones taken out or a call stop a player without asking the deck.
        player.addListener('playingChange', ({ isPlaying }) => {
          clearTimeout(timers.get(side));
          if (!isPlaying && deck.expects(side)) {
            const stop = () => deck.expects(side) && !player.playing && deck.pause();
            timers.set(side, setTimeout(stop, STOPPED_MS));
          }
        }),
      ];
    });
    // The system stops the players in the background. Without this the clock would think they are still going.
    const appState = AppState.addEventListener('change', (next) => {
      clearTimeout(timers.get('return'));
      if (next !== 'active') {
        deck.pause();
        leftAt ??= deck.place;
        return;
      }
      const back = () => {
        if (dropped) {
          setLost(leftAt);
        }
        leftAt = null;
      };
      timers.set('return', setTimeout(back, RETURN_MS));
    });
    check();
    return () => {
      listeners.forEach((listener) => listener.remove());
      timers.forEach((timer) => clearTimeout(timer));
      appState.remove();
      deck.dispose();
    };
  }, [players, deck]);

  return { deck, view, ready: readyDeck === deck, failed, lost, measured, playhead };
}
