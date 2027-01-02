// Whether this phone is linked, or linking, to a spray wall's WLED controller
// over Bluetooth. Kept apart from wled-ble-native.ts, which loads only for a
// deliberate lighting operation, so anybody can ask without loading it.

import { useSyncExternalStore } from 'react';

let openLinks = 0;
const listeners = new Set<() => void>();

function changeOpenLinks(by: 1 | -1): void {
  openLinks += by;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const isWledBleLinkOpen = (): boolean => openLinks > 0;

/** wled-ble-native.ts only: an operation took the controller. Call the result once it let go. */
export function noteWledBleLinkOpened(): () => void {
  changeOpenLinks(1);
  let isReleased = false;
  return () => {
    if (!isReleased) {
      isReleased = true;
      changeOpenLinks(-1);
    }
  };
}

export function useIsWledBleLinkOpen(): boolean {
  return useSyncExternalStore(subscribe, isWledBleLinkOpen, isWledBleLinkOpen);
}
