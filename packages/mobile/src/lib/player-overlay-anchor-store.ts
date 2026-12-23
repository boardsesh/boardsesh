import { useSyncExternalStore } from 'react';

/**
 * Where a toast or snackbar floats over the player when its default spot, low
 * over the first section's header, isn't there: with every section hidden the
 * controls run down to the safe area. Published by the player from its measured
 * header (`usePublishPlayerOverlayAnchor`), read above it by
 * `useFloatingMessageBottom`. A distance from the window's bottom edge, or null
 * for the default spot.
 */
let playerOverlayBottom: number | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): number | null {
  return playerOverlayBottom;
}

export function publishPlayerOverlayBottom(bottom: number | null): void {
  if (playerOverlayBottom === bottom) {
    return;
  }
  playerOverlayBottom = bottom;
  for (const listener of listeners) {
    listener();
  }
}

export function usePlayerOverlayBottom(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
