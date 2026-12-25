import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { useSegments } from 'expo-router';

// The Post screen can be open with nothing of it drawn, so the screen that it was opened from is still the one
// in sight (`pickVideoToPost`). Whatever goes by the route to know what a climber sees asks here instead.

const POST_ROUTE = 'post-video';

type PostScreen = {
  /** Its draft. */
  id: string;
  /** What it was opened from. Null for one that had something to see from the start. */
  routeUnder: readonly string[] | null;
  isSeeThrough: boolean;
};

let routeOnTop: readonly string[] = [];
/** Every one that is open. A video shared from another app opens one on top of one that still picks. */
let postScreens: readonly PostScreen[] = [];
const listeners = new Set<() => void>();

function change(next: readonly PostScreen[]) {
  postScreens = next;
  listeners.forEach((listener) => listener());
}

export const publishRouteOnTop = (segments: readonly string[]): void => {
  routeOnTop = segments;
};

/** Right before a Post screen opens. */
export function postScreenOpens(id: string, { hasVideo }: { hasVideo: boolean }): void {
  change([...postScreens, { id, routeUnder: hasVideo ? null : routeOnTop, isSeeThrough: !hasVideo }]);
}

export const postScreenCloses = (closed: string | undefined): void =>
  change(postScreens.filter(({ id }) => id !== closed));

/** Whether this Post screen shows what is under it. */
export const setSeeThrough = (changed: string, isSeeThrough: boolean): void =>
  change(postScreens.map((screen) => (screen.id === changed ? { ...screen, isSeeThrough } : screen)));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useIsSeeThrough(asked: string | undefined): boolean {
  const read = () => postScreens.find(({ id }) => id === asked)?.isSeeThrough ?? false;
  return useSyncExternalStore(subscribe, read, read);
}

const lastOpened = () => postScreens.at(-1);

/**
 * `useSegments()` of the route that the climber sees. On an iPhone it stays the one underneath for as long as
 * the Post screen is open: everything else is behind that screen anyway, and has nothing to put back when it is
 * gone. On Android the queue bar and the banners are drawn on top of every screen, so there they have to leave.
 */
export function useSegmentsInSight(): readonly string[] {
  const segments: readonly string[] = useSegments();
  const top = useSyncExternalStore(subscribe, lastOpened, lastOpened);
  if (segments[0] !== POST_ROUTE || !top?.routeUnder) {
    return segments;
  }
  return top.isSeeThrough || Platform.OS === 'ios' ? top.routeUnder : segments;
}
