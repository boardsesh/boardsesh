import { useEffect, useState } from 'react';

/** How long the replay's big number takes to count up to its value. */
export const COUNT_UP_MS = 900;
/** One step every 50 ms: 18 renders of one Text, then it stops. */
const COUNT_UP_STEP_MS = 50;

/** The number shown `elapsedMs` into the count-up: an ease-out from 0 to `target`. */
export function countUpValue(target: number, elapsedMs: number, durationMs = COUNT_UP_MS): number {
  if (!(durationMs > 0) || elapsedMs >= durationMs) {
    return target;
  }
  const progress = Math.max(0, elapsedMs) / durationMs;
  const eased = 1 - (1 - progress) ** 3;
  return Math.round(target * eased);
}

/**
 * Counts from 0 up to `target` over 900 ms, once, on a JS timer that stops
 * when it lands. Off (Reduce Motion, a capture) shows the value at once. Only
 * the component holding the number re-renders.
 */
export function useCountUp(target: number, animate: boolean): number {
  const [value, setValue] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate) {
      setValue(target);
      return undefined;
    }
    const startedAt = Date.now();
    setValue(0);
    const timer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setValue(countUpValue(target, elapsed));
      if (elapsed >= COUNT_UP_MS) {
        clearInterval(timer);
      }
    }, COUNT_UP_STEP_MS);
    return () => clearInterval(timer);
  }, [target, animate]);
  return value;
}
