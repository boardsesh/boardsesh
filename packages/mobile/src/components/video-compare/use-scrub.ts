import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { hapticSelection } from '../../lib/haptics';
import { nearestStop } from './nearest-stop';

/** A finger this close to a stop means that stop. */
const STOP_REACH = 10;
/** Seeking on every frame of a drag asks more of a decoder than it can show. */
export const SEEK_EVERY_MS = 60;

type Scrub = {
  /** Room beside the track that takes a finger too, for a thumb at either end. */
  gutter?: number;
  /** Points wide, and the seconds that stands for. */
  width: number;
  total: number;
  /** Moments that catch the finger, with a tick. */
  stops: readonly number[];
  /** Kept under the finger on every frame, ahead of the seeks. */
  follow?: SharedValue<number>;
  onGrab?: () => void;
  onSeek: (to: number) => void;
  onRelease?: () => void;
};

/** Drag or tap along a track to move through a video. */
export function useScrub({ gutter = 0, width, total, stops, follow, onGrab, onSeek, onRelease }: Scrub) {
  const lastSeek = useSharedValue(0);
  const lastStop = useSharedValue(-1);
  return useMemo(() => {
    const places = stops.map((time) => (time / total) * width);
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
    const drag = Gesture.Pan()
      .activeOffsetX([-4, 4])
      .onStart(({ x }) => {
        if (onGrab) {
          runOnJS(onGrab)();
        }
        seekTo(x, true);
      })
      .onUpdate(({ x }) => seekTo(x, false))
      .onEnd(({ x }) => seekTo(x, true))
      .onFinalize((_event, moved) => {
        if (moved && onRelease) {
          runOnJS(onRelease)();
        }
      });
    const tap = Gesture.Tap().onEnd(({ x }) => seekTo(x, true));
    return Gesture.Race(drag, tap);
  }, [gutter, width, stops, total, follow, onGrab, onSeek, onRelease, lastStop, lastSeek]);
}
