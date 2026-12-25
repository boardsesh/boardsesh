import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { SEEK_EVERY_MS } from '../video-compare/use-scrub';

const HOLD_MS = 300;
/** A finger that moved this far is not tapping or holding any more. */
export const MOVED = 10;
/** A thumb that rests on the glass for a few seconds rolls about, and that must not end the hold. */
const HOLD_DRIFT = 60;
/** The edges belong to the phone's own gestures. */
const EDGE = 24;

type PageGestures = {
  isEnabled: boolean;
  /** Points that stand for the whole video. */
  width: number;
  total: number;
  playhead: SharedValue<number>;
  onTap: () => void;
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
 * The tap answers as soon as the finger is up. A double tap has to run next to it (`Gesture.Simultaneous`),
 * never before it (`Gesture.Exclusive`), or every pause would wait for a second tap that isn't coming.
 */
export function usePageGestures({
  isEnabled,
  width,
  total,
  playhead,
  onTap,
  onHold,
  onLetGo,
  onGrab,
  onSeek,
  onRelease,
  onCutOff,
}: PageGestures) {
  const from = useSharedValue(0);
  const lastSeek = useSharedValue(0);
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
      .onEnd((_event, isTap) => {
        if (isTap) {
          runOnJS(onTap)();
        }
      });
    return Gesture.Race(drag, hold, tap);
  }, [isEnabled, width, total, playhead, from, lastSeek, onTap, onHold, onLetGo, onGrab, onSeek, onRelease, onCutOff]);
}
