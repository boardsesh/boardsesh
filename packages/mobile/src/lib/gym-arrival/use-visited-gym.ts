import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { getArrivalVisit, subscribeToVisit } from './arrival-store';
import { VISIT_MAX_GAP_MS } from './arrival-visit';
import { useGymArrivalEnabled } from './gym-arrival-flags';

/**
 * The gym this climber is at, for what shows only there. A visit holds for 4 hours
 * after the gym was last detected, so they can have left by now: never act on it by
 * itself. Null with gym arrival switched off, and for a board with no gym.
 */
export function useVisitedGym(userId: string | null): string | null {
  const isEnabled = useGymArrivalEnabled();
  const read = () => (isEnabled ? getArrivalVisit(userId) : null);
  const visit = useSyncExternalStore(subscribeToVisit, read, read);
  const [, drawAgain] = useReducer((count: number) => count + 1, 0);
  const lastDetectedAt = visit?.lastDetectedAt ?? null;
  useEffect(() => {
    if (lastDetectedAt === null) {
      return;
    }
    const timer = setTimeout(drawAgain, lastDetectedAt + VISIT_MAX_GAP_MS - Date.now());
    return () => clearTimeout(timer);
  }, [lastDetectedAt]);
  return visit?.place.gymUuid ?? null;
}
