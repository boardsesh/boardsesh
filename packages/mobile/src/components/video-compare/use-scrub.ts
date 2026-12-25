import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { hapticSelection } from '../../lib/haptics';
import { nearestStop } from './nearest-stop';

/** A finger this close to a stop means that stop. */
const STOP_REACH = 10;
/** Pins hang from the top of a track. A tap below them means that moment, however close a pin is. */
export const MARK_DEPTH = 24;
/** Points sideways that make a drag. */
const SLOP = 4;
/** Seeking on every frame of a drag asks more of a decoder than it can show. */
export const SEEK_EVERY_MS = 60;

type Scrub = {
  isEnabled?: boolean;
  /**
   * For a track on pages that turn up and down. This far up or down first is a swipe, and not a drag any more.
   * A drag takes as much sideways, or it would win from every swipe that is a bit slanted.
   */
  yieldsAt?: number;
  /** Room beside the track that takes a finger too, for a thumb at either end. */
  gutter?: number;
  /** Points wide, and the seconds that stands for. */
  width: number;
  total: number;
  /** Moments that catch the finger, with a tick. */
  stops: readonly number[];
  /** Moments a tap goes to. A drag passes them by. */
  marks?: readonly number[];
  onMark?: (index: number) => void;
  /** Kept under the finger on every frame, ahead of the seeks. */
  follow?: SharedValue<number>;
  onGrab?: () => void;
  onSeek: (to: number) => void;
  onRelease?: () => void;
  /** Instead of `onRelease`, for a drag that the phone took away. */
  onCutOff?: () => void;
};

const NO_MARKS: readonly number[] = [];

/** Drag or tap along a track to move through a video. */
export function useScrub({
  isEnabled = true,
  yieldsAt,
  gutter = 0,
  width,
  total,
  stops,
  marks = NO_MARKS,
  onMark,
  follow,
  onGrab,
  onSeek,
  onRelease,
  onCutOff,
}: Scrub) {
  const isHeld = useSharedValue(false);
  const lastSeek = useSharedValue(0);
  const lastStop = useSharedValue(-1);
  return useMemo(() => {
    const places = stops.map((time) => (time / total) * width);
    const markPlaces = marks.map((time) => (time / total) * width);
    const seekTo = (x: number, always: boolean) => {
      'worklet';
      if (width <= 0) {
        return;
      }
      const at = Math.min(width, Math.max(0, x - gutter));
      const stop = nearestStop(places, at, STOP_REACH);
      if (stop !== -1 && stop !== lastStop.value) {
        runOnJS(hapticSelection)();
      }
      lastStop.value = stop;
      const to = stop === -1 ? (at / width) * total : stops[stop];
      if (follow) {
        follow.value = to;
      }
      const now = Date.now();
      if (always || now - lastSeek.value >= SEEK_EVERY_MS) {
        lastSeek.value = now;
        runOnJS(onSeek)(to);
      }
    };
    const slop = yieldsAt ?? SLOP;
    const drag = Gesture.Pan()
      .enabled(isEnabled)
      .activeOffsetX([-slop, slop])
      .onStart(({ x }) => {
        isHeld.value = true;
        if (onGrab) {
          runOnJS(onGrab)();
        }
        seekTo(x, true);
      })
      .onUpdate(({ x }) => seekTo(x, false))
      .onEnd(({ x }) => seekTo(x, true))
      // Also when the phone takes the touch away.
      .onFinalize((_event, isWhole) => {
        const wasHeld = isHeld.value;
        isHeld.value = false;
        const done = isWhole ? onRelease : (onCutOff ?? onRelease);
        if (wasHeld && done) {
          runOnJS(done)();
        }
      });
    if (yieldsAt !== undefined) {
      drag.failOffsetY([-yieldsAt, yieldsAt]);
    }
    const tap = Gesture.Tap()
      .enabled(isEnabled)
      .onEnd(({ x, y }) => {
        const mark = y <= MARK_DEPTH ? nearestStop(markPlaces, x - gutter, STOP_REACH) : -1;
        if (mark !== -1 && onMark) {
          runOnJS(hapticSelection)();
          runOnJS(onMark)(mark);
        } else {
          seekTo(x, true);
        }
      });
    return Gesture.Race(drag, tap);
  }, [
    isEnabled,
    yieldsAt,
    gutter,
    width,
    stops,
    marks,
    onMark,
    total,
    follow,
    onGrab,
    onSeek,
    onRelease,
    onCutOff,
    isHeld,
    lastStop,
    lastSeek,
  ]);
}
