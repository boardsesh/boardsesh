// Whether the Climbs list is in use. A finding that lands once Climbs is open may
// change the list under the climber only while they have done nothing with it: no
// scroll, tap, search or filter, and nothing opened from it. After that they get
// the card above the list instead (ClimbsArrivalCard.tsx).

import { useSyncExternalStore } from 'react';

let isTouched = false;
const listeners = new Set<() => void>();

function become(next: boolean): void {
  if (next !== isTouched) {
    isTouched = next;
    listeners.forEach((listener) => listener());
  }
}

/** The climber came to Climbs from somewhere else. Nothing on it has been used yet. */
export const beginClimbsVisit = (): void => become(false);

/** They did something with the list, or something lies over it. */
export const noteClimbsTouched = (): void => become(true);

export const isClimbsTouched = (): boolean => isTouched;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useIsClimbsTouched = (): boolean => useSyncExternalStore(subscribe, isClimbsTouched, isClimbsTouched);
