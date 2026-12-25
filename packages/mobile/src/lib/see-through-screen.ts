import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { useSegments } from 'expo-router';

// The Post screen can be open with nothing of it drawn, so the screen that it was opened from is still the one
// in sight (`pickVideoToPost`). Whatever goes by the route to know what a climber sees asks here instead.

const POST_ROUTE = 'post-video';

let routeOnTop: readonly string[] = [];
/** What a Post screen was opened from. Null for one that had something to see from the start. */
let routeUnder: readonly string[] | null = null;
let isSeeThrough = false;
const listeners = new Set<() => void>();

export const publishRouteOnTop = (segments: readonly string[]): void => {
  routeOnTop = segments;
};

/** Whether the Post screen shows what is under it. */
export function setSeeThrough(next: boolean): void {
  if (next !== isSeeThrough) {
    isSeeThrough = next;
    listeners.forEach((listener) => listener());
  }
}

/** Right before a Post screen opens. */
export function postScreenOpens({ hasVideo }: { hasVideo: boolean }): void {
  routeUnder = hasVideo ? null : routeOnTop;
  setSeeThrough(!hasVideo);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = () => isSeeThrough;
export const useIsSeeThrough = (): boolean => useSyncExternalStore(subscribe, read, read);

/**
 * `useSegments()` of the route that the climber sees. On an iPhone it stays the one underneath for as long as
 * the Post screen is open: everything else is behind that screen anyway, and has nothing to put back when it is
 * gone. On Android the queue bar and the banners are drawn on top of every screen, so there they have to leave.
 */
export function useSegmentsInSight(): readonly string[] {
  const segments: readonly string[] = useSegments();
  const isUnderInSight = useIsSeeThrough() || Platform.OS === 'ios';
  return segments[0] === POST_ROUTE && routeUnder !== null && isUnderInSight ? routeUnder : segments;
}
