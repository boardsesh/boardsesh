import { useSyncExternalStore } from 'react';

// Whether climbs are being taken off the list all at once, by Clear list or Remove
// sent climbs: from the confirm until the list has been read again.

let isClearing = false;
const listeners = new Set<() => void>();

const isClimbLaterClearing = (): boolean => isClearing;

export function setClimbLaterClearing(next: boolean): void {
  isClearing = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useIsClimbLaterClearing(): boolean {
  return useSyncExternalStore(subscribe, isClimbLaterClearing, isClimbLaterClearing);
}
