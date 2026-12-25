import { useEffect, useState, useSyncExternalStore } from 'react';
import { freshBetaPulls } from '../../lib/climb-videos/refresh-fresh-beta';

/** How long links that are here wait for the videos that go in front of them. */
export const LINKS_WAIT_MS = 1_000;

type Shelf = {
  /** The videos posted here may still come. */
  isWaiting: boolean;
  hasVideos: boolean;
  hasLinks: boolean;
};

/**
 * Whether the links lead Fresh beta. Videos posted here do, unless the links were already on screen without them:
 * then the videos go after them, and nothing moves under a finger. Another `board` starts over, also when they come
 * back to it, and so does a pull to refresh.
 */
export function useLinksFirst(board: string, { isWaiting, hasVideos, hasLinks }: Shelf): boolean {
  const pulls = useSyncExternalStore(freshBetaPulls.subscribe, freshBetaPulls.get);
  const visit = `${board} ${pulls}`;
  const [shownOn, setShownOn] = useState<string | null>(null);
  const isFirst = shownOn === visit;
  if (shownOn !== null && !isFirst) {
    setShownOn(null);
  }
  const isAlone = hasLinks && !hasVideos && !isFirst;
  useEffect(() => {
    if (!isAlone) {
      return;
    }
    if (!isWaiting) {
      setShownOn(visit);
      return;
    }
    const timer = setTimeout(() => setShownOn(visit), LINKS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isAlone, isWaiting, visit]);
  return isFirst;
}
