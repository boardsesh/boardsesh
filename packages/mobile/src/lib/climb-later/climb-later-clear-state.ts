import { useSyncExternalStore } from 'react';

// What Clear list and Remove sent climbs are doing right now. Counting: from the tap
// until the confirm opens, which takes as long as this phone's own saves and sends
// take to go out. Clearing: from the confirm until the list has been read again.

function createFlag() {
  let isOn = false;
  const listeners = new Set<() => void>();
  return {
    get: () => isOn,
    set: (next: boolean) => {
      isOn = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const counting = createFlag();
const clearing = createFlag();

export const isClimbLaterCounting = counting.get;
export const setClimbLaterCounting = counting.set;
export const setClimbLaterClearing = clearing.set;

export function useIsClimbLaterCounting(): boolean {
  return useSyncExternalStore(counting.subscribe, counting.get, counting.get);
}

export function useIsClimbLaterClearing(): boolean {
  return useSyncExternalStore(clearing.subscribe, clearing.get, clearing.get);
}

/** For another climber, or none. */
export function resetClimbLaterClearState(): void {
  counting.set(false);
  clearing.set(false);
}
