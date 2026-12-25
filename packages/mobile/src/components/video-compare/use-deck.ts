import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { applyPlayerTrim, clipSeconds, clipTime } from './player-trim';
import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { Easing, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import type { VideoPlayer, VideoSource } from 'expo-video';
import { SIDES, type Side, type SideTimes, type Timeline } from '@boardsesh/video-compare';
import { limitReadAhead } from '../../lib/video-read-ahead';
import { CompareDeck, viewAt, type DeckView, type Opening } from './compare-deck';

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

/** `source` is what the player was made with. Another kind of source needs another player. */
export function preparePlayer(player: VideoPlayer, source: VideoSource, clip?: ComparedVideo) {
  applyPlayerTrim(player, clip);
  limitReadAhead(player, source);
  player.muted = true;
  // Watching beta never stops the climber's music.
  player.audioMixingMode = 'mixWithOthers';
  player.timeUpdateEventInterval = REPORT_SECONDS;
}

/** Hears every report of the players, about 20 times a second. */
export type OnClock = (playhead: number, steady: boolean, rate: number) => void;

/** A deck that hears everything its players report. `opening` and `onClock` have to be stable. */
export function useDeck(players: DeckPlayers, opening: Opening, onClock?: OnClock) {
  const [readyDeck, setReadyDeck] = useState<CompareDeck | null>(null);
  const [failed, setFailed] = useState(false);
  const [lost, setLost] = useState<Opening | null>(null);
  // The players know better than the photo library where a file ends.
  const [measured, setMeasured] = useState<Partial<SideTimes>>({});
  // Where it opens, so the scrubber doesn't start from 0 while the video loads.
  const [view, setView] = useState<DeckView>(() => viewAt(opening));
  const playhead = useSharedValue(opening.at);

  const deck = useMemo(
    () =>
      new CompareDeck(
        players,
        {
          onView: setView,
          onClock: (now, steady, rate) => {
            playhead.value = steady ? withTiming(now, GLIDE) : now;
            onClock?.(now, steady, rate);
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
    // Headphones taken out or a call stop a player without asking the deck. One that is still loading
    // stands still as well, and goes on by itself.
    const watchForStop = (side: Side, player: VideoPlayer) => {
      clearTimeout(timers.get(side));
      const wasStopped = () => deck.expects(side) && !player.playing && statuses.get(side) !== 'loading';
      if (wasStopped()) {
        timers.set(
          side,
          setTimeout(() => wasStopped() && deck.pause(), STOPPED_MS),
        );
      }
    };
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
        if (used.some(({ player }) => clipSeconds(player) <= 0)) {
          setFailed(true);
          return;
        }
        setMeasured((known) =>
          used.every(({ side, player }) => known[side] === clipSeconds(player))
            ? known
            : { ...known, ...Object.fromEntries(used.map(({ side, player }) => [side, clipSeconds(player)])) },
        );
        setReadyDeck(deck);
      }
    };
    const listeners = used.flatMap(({ side, player }) => {
      // Asking a player where it is waits for it, which a drag while lining up would feel.
      const report = (read: () => number) => {
        // Android reports a seek as done before the frame has loaded.
        if (deck.listens && statuses.get(side) === 'readyToPlay') {
          deck.send({ type: 'time', side, at: clipTime(player, read()) });
        }
      };
      return [
        player.addListener('statusChange', ({ status }) => {
          statuses.set(side, status);
          watchForStop(side, player);
          check();
          report(() => player.currentTime);
        }),
        // The length can come after the status.
        player.addListener('sourceLoad', check),
        player.addListener('timeUpdate', ({ currentTime }) => report(() => currentTime)),
        player.addListener('playToEnd', () => deck.send({ type: 'finished', side })),
        player.addListener('playingChange', () => watchForStop(side, player)),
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
