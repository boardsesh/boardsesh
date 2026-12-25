import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { SEEK_EVERY_MS } from '../video-compare/use-scrub';

const HOLD_MS = 300;
/** A finger that moved this far is not tapping or holding any more. */
export const MOVED = 10;
/** A thumb that rests on the glass for a few seconds rolls about, and that must not end the hold. */
const HOLD_DRIFT = 60;
/**
 * Two taps with no more than this between them are one double tap, from one finger up to the next. The first
 * did what a tap does, so nothing waits for this.
 */
const DOUBLE_TAP_MS = 350;
/** The edges belong to the phone's own gestures. */
const EDGE = 24;

type PageGestures = {
  isEnabled: boolean;
  /** Points that stand for the whole video. */
  width: number;
  total: number;
  playhead: SharedValue<number>;
  onTap: () => void;
  /** The second of two quick taps, and every quick one after it, with where on the footage. Null: it is one more tap. */
  onTapAgain: ((x: number, y: number) => void) | null;
  onHold: () => void;
  /** After every touch that could have been a hold. */
  onLetGo: () => void;
  onGrab: () => void;
  onSeek: (to: number) => void;
  onRelease: () => void;
  /** Instead of `onRelease`, for a drag that the phone took away. */
  onCutOff: () => void;
};

/**
 * What a finger does on the footage: tap, hold, or drag sideways. A drag up or down is left for whoever pages.
 *
 * The tap answers as soon as the finger is up. A double tap is no gesture of its own: the phone would hold back
 * every pause until it knows that there is no second tap. It is two taps in a row, and the second one undoes the
 * first. So a finger that holds, drags or swipes is never half of one.
 */
export function usePageGestures({
  isEnabled,
  width,
  total,
  playhead,
  onTap,
  onTapAgain,
  onHold,
  onLetGo,
  onGrab,
  onSeek,
  onRelease,
  onCutOff,
}: PageGestures) {
  const from = useSharedValue(0);
  const lastSeek = useSharedValue(0);
  const lastTap = useSharedValue(0);
  return useMemo(() => {
    const seek = (moved: number, always: boolean) => {
      'worklet';
      const now = Date.now();
      if (width > 0 && (always || now - lastSeek.value >= SEEK_EVERY_MS)) {
        lastSeek.value = now;
        runOnJS(onSeek)(Math.min(total, Math.max(0, from.value + (moved / width) * total)));
      }
    };
    const drag = Gesture.Pan()
      .enabled(isEnabled)
      .activeOffsetX([-MOVED, MOVED])
      .failOffsetY([-MOVED, MOVED])
      .hitSlop({ left: -EDGE, right: -EDGE })
      .onStart(() => {
        lastTap.value = 0;
        from.value = playhead.value;
        runOnJS(onGrab)();
      })
      .onUpdate(({ translationX }) => seek(translationX, false))
      .onEnd(({ translationX }, isWhole) => {
        seek(translationX, true);
        if (!isWhole) {
          runOnJS(onCutOff)();
        }
      })
      .onFinalize((_event, moved) => {
        if (moved) {
          runOnJS(onRelease)();
        }
      });
    const hold = Gesture.LongPress()
      .enabled(isEnabled)
      .minDuration(HOLD_MS)
      .maxDistance(HOLD_DRIFT)
      .onStart(() => runOnJS(onHold)())
      .onFinalize(() => runOnJS(onLetGo)());
    const tap = Gesture.Tap()
      .enabled(isEnabled)
      .maxDuration(HOLD_MS)
      .maxDistance(MOVED)
      .onEnd(({ x, y }, isTap) => {
        if (!isTap) {
          return;
        }
        const now = Date.now();
        const isAgain = now - lastTap.value <= DOUBLE_TAP_MS;
        lastTap.value = now;
        if (isAgain && onTapAgain) {
          runOnJS(onTapAgain)(x, y);
        } else {
          runOnJS(onTap)();
        }
      });
    return Gesture.Race(drag, hold, tap);
  }, [
    isEnabled,
    width,
    total,
    playhead,
    from,
    lastSeek,
    lastTap,
    onTap,
    onTapAgain,
    onHold,
    onLetGo,
    onGrab,
    onSeek,
    onRelease,
    onCutOff,
  ]);
}
