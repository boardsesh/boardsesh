import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Easing, ReduceMotion, withTiming, type SharedValue } from 'react-native-reanimated';

type Run = { fromMs: number; toMs: number; since: number; timer: ReturnType<typeof setTimeout> };

/**
 * Runs the playhead from somewhere on the board before the video to where the video starts. There is no footage
 * there for a player to play, so this keeps the time, and says once it is over.
 */
export function useCardClock(playhead: SharedValue<number>) {
  const running = useRef<Run | null>(null);
  /** Where it was, or null when it wasn't running. */
  const stop = useCallback((): number | null => {
    const { current: run } = running;
    if (!run) {
      return null;
    }
    clearTimeout(run.timer);
    running.current = null;
    return Math.min(run.toMs, run.fromMs + Date.now() - run.since);
  }, []);
  const start = useCallback(
    (fromMs: number, toMs: number, onEnd: () => void) => {
      stop();
      const duration = Math.max(0, toMs - fromMs);
      const timer = setTimeout(() => {
        running.current = null;
        playhead.value = toMs;
        onEnd();
      }, duration);
      running.current = { fromMs, toMs, since: Date.now(), timer };
      playhead.value = fromMs;
      // It moves nothing, it only counts. With Reduce Motion it would be at the end at once, and the board gone.
      playhead.value = withTiming(toMs, { duration, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    },
    [stop, playhead],
  );
  const isRunning = useCallback(() => running.current !== null, []);
  useEffect(() => () => void stop(), [stop]);
  return useMemo(() => ({ start, stop, isRunning }), [start, stop, isRunning]);
}
