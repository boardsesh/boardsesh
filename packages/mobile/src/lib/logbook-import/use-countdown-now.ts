import { useEffect, useState } from 'react';

/**
 * The current time, ticking once a second until `until` (epoch ms) has passed,
 * so a "Try again in 0:42" line counts down and the button comes back on its
 * own. Still while there is nothing to wait for.
 */
export function useCountdownNow(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (until === null || until <= Date.now()) {
      return;
    }
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= until) {
        clearInterval(timer);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return now;
}
