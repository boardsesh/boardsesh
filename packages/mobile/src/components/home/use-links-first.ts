import { useEffect, useState } from 'react';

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
 * then the videos go after them, and nothing moves under a finger. Another `board` starts over.
 */
export function useLinksFirst(board: string, { isWaiting, hasVideos, hasLinks }: Shelf): boolean {
  const [shownOn, setShownOn] = useState<string | null>(null);
  const isFirst = shownOn === board;
  const isAlone = hasLinks && !hasVideos && !isFirst;
  useEffect(() => {
    if (!isAlone) {
      return;
    }
    if (!isWaiting) {
      setShownOn(board);
      return;
    }
    const timer = setTimeout(() => setShownOn(board), LINKS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isAlone, isWaiting, board]);
  return isFirst;
}
