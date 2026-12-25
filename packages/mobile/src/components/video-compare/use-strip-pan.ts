import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useSharedValue,
  withDecay,
  type SharedValue,
} from 'react-native-reanimated';
import { hapticSelection } from '../../lib/haptics';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { onFrame } from './frames';
import { nearestStop } from './nearest-stop';
import { SEEK_EVERY_MS } from './use-scrub';

/** Points a second of video takes. A frame of most videos is two points. */
export const SECOND = 60;
/** Pins hang from the top of a strip. A tap below them means nothing, however close a pin is. */
const MARK_DEPTH = 24;
/** A finger this close to a pin means that pin. */
const PIN_REACH = 22;
/** Points a second. A slower finger wants the strip to stop where it is. */
const FLICK = 200;
/** Stops sooner than a list, because a match is never far away. */
const SLOWS_BY = 0.995;

const STILL = 0;
const HELD = 1;
const COASTING = 2;
/** A finger came down on a coasting strip. */
const CAUGHT = 3;

type StripPan = {
  width: number;
  /** Where the video is, for whenever no finger is ahead of it. */
  at: number;
  /** Hears how to stop this strip, for when something else moves the video or uses where it is. */
  onStrip: (stopAt: (at: number) => void) => () => void;
  last: number;
  frame: number;
  marks: readonly number[];
  onMark: (index: number) => void;
  onSeek: (to: number) => void;
  onHold: (isHeld: boolean) => void;
};

/**
 * Pulls a strip along under a fixed line. A touch never moves it by itself, a
 * flick lets it coast, and it always comes to rest on a frame.
 */
export function useStripPan({ width, at, onStrip, last, frame, marks, onMark, onSeek, onHold }: StripPan): {
  gesture: ReturnType<typeof Gesture.Race>;
  /** Points of strip that have passed the line. */
  spot: SharedValue<number>;
  /** Goes to a moment at once, also out of a coast. */
  goTo: (to: number) => void;
} {
  const still = useReduceMotion();
  const spot = useSharedValue(at * SECOND);
  const phase = useSharedValue(STILL);
  const from = useSharedValue(0);
  /** This touch stopped a coasting strip, which is all it is for. */
  const caught = useSharedValue(false);
  const isMoving = useRef(false);
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; to: number | null } | null>(null);

  const forget = useCallback(() => {
    if (waiting.current) {
      clearTimeout(waiting.current.timer);
      waiting.current = null;
    }
  }, []);
  const grab = useCallback(() => {
    isMoving.current = true;
    onHold(true);
  }, [onHold]);
  /** Seeking on every frame of a drag asks too much of a decoder, but the last one always counts. */
  const pass = useCallback(
    (to: number) => {
      if (!isMoving.current) {
        return;
      }
      if (waiting.current) {
        waiting.current.to = to;
        return;
      }
      const seekAndWait = (next: number) => {
        onSeek(next);
        const timer = setTimeout(() => {
          const later = waiting.current?.to ?? null;
          waiting.current = null;
          if (later !== null) {
            seekAndWait(later);
          }
        }, SEEK_EVERY_MS);
        waiting.current = { timer, to: null };
      };
      seekAndWait(to);
    },
    [onSeek],
  );
  const letGo = useCallback(() => {
    forget();
    if (isMoving.current) {
      isMoving.current = false;
      onHold(false);
    }
  }, [forget, onHold]);
  const rest = useCallback(
    (to: number) => {
      if (isMoving.current) {
        // In this order: on iOS a held player skips a seek to where the last drag took it.
        letGo();
        onSeek(to);
      }
    },
    [onSeek, letGo],
  );
  const stopAt = useCallback(
    (to: number) => {
      letGo();
      phase.value = STILL;
      // Ends a coast as well.
      spot.value = to * SECOND;
    },
    [letGo, phase, spot],
  );
  const latest = useRef(at);
  useEffect(() => {
    latest.current = at;
  }, [at]);
  /** For a drag that something else ended, maybe before this side had heard of it. */
  const giveUp = useCallback(() => {
    if (isMoving.current) {
      stopAt(latest.current);
    }
  }, [stopAt]);
  const goTo = useCallback(
    (to: number) => {
      stopAt(to);
      onSeek(to);
    },
    [stopAt, onSeek],
  );

  useEffect(() => onStrip(stopAt), [onStrip, stopAt]);
  useEffect(() => {
    // Under a finger the strip is already ahead of its own seeks.
    if (isMoving.current) {
      return;
    }
    runOnUI((to: number) => {
      'worklet';
      // A new drag is known here first.
      if (phase.value === STILL) {
        spot.value = to;
      }
    })(at * SECOND);
  }, [at, phase, spot]);
  useEffect(
    () => () => {
      forget();
      isMoving.current = false;
      cancelAnimation(spot);
    },
    [forget, spot],
  );

  useAnimatedReaction(
    () => (phase.value === STILL ? null : Math.min(last, onFrame(spot.value / SECOND, frame))),
    (to, before) => {
      if (to !== null && to !== before) {
        runOnJS(pass)(to);
      }
    },
    [last, frame, pass],
  );

  const gesture = useMemo(() => {
    const end = last * SECOND;
    const settle = () => {
      'worklet';
      const to = Math.min(last, onFrame(spot.value / SECOND, frame));
      phase.value = STILL;
      spot.value = to * SECOND;
      runOnJS(rest)(to);
    };
    const drag = Gesture.Pan()
      .activeOffsetX([-4, 4])
      .onBegin(() => {
        caught.value = phase.value === COASTING;
        if (caught.value) {
          phase.value = CAUGHT;
          cancelAnimation(spot);
        }
      })
      .onStart(({ translationX }) => {
        cancelAnimation(spot);
        phase.value = HELD;
        // From here, so the points it took to notice a drag don't make it jump.
        from.value = spot.value + translationX;
        runOnJS(grab)();
      })
      .onUpdate(({ translationX }) => {
        if (phase.value !== HELD) {
          return;
        }
        const to = Math.min(end, Math.max(0, from.value - translationX));
        spot.value = to;
        // At either end, turning around moves it again right away.
        from.value = to + translationX;
      })
      .onEnd(({ velocityX }) => {
        if (phase.value === HELD && !still && Math.abs(velocityX) > FLICK) {
          phase.value = COASTING;
          spot.value = withDecay(
            { velocity: -velocityX, deceleration: SLOWS_BY, clamp: [0, end] },
            (finished?: boolean) => {
              if (finished && phase.value === COASTING) {
                settle();
              } else if (phase.value === STILL) {
                runOnJS(giveUp)();
              }
            },
          );
        }
      })
      // Also when the phone takes the touch away.
      .onFinalize(() => {
        if (phase.value === HELD || phase.value === CAUGHT) {
          settle();
        } else if (phase.value === STILL) {
          runOnJS(giveUp)();
        }
      });
    const tap = Gesture.Tap().onEnd(({ x, y }) => {
      const places = marks.map((time) => time * SECOND);
      const isOnMark = y <= MARK_DEPTH && !caught.value;
      const mark = isOnMark ? nearestStop(places, spot.value + x - width / 2, PIN_REACH) : -1;
      if (mark !== -1) {
        runOnJS(hapticSelection)();
        runOnJS(onMark)(mark);
      }
    });
    return Gesture.Race(drag, tap);
  }, [width, last, frame, marks, still, onMark, grab, giveUp, rest, spot, phase, from, caught]);

  return { gesture, spot, goTo };
}
