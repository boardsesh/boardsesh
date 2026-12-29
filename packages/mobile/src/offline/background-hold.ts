// Lets a board download the climber started keep going while the phone is locked.
//
// Only for a download a person started, and only while an OS task keeps the
// process running for it. Never for automatic sync. The rules and the expiry
// order are in docs/data/offline-sync.md ("Background hold").
//
// One caller: `lib/long-tasks/background/download-hold.ts`, which goes by
// whether downloads are on the system's card. Don't hold from anywhere else: a
// hold with no card is the crash the guard prevents.
import {
  offlineBoardKeyForBoard,
  setBackgrounded,
  setBackgroundHold,
  type OfflineBoardLike,
} from '@boardsesh/offline-sync';

/**
 * Hold these boards. Replaces the previous hold; an empty list releases it.
 *
 * Takes boards, not keys: a key built differently from the ones in
 * `syncEnabledBoards` would match nothing, and the download would just pause.
 *
 * With the app already in the background, call this only once the system task is
 * confirmed running: it lets a sync that was stopping carry on.
 */
export function holdDownloadsInBackground(boards: readonly OfflineBoardLike[]): void {
  setBackgroundHold(new Set(boards.map(offlineBoardKeyForBoard)));
}

/** End the hold. In the background, every guard in the engine reads "stop" by the time this returns. */
export function releaseBackgroundHold(): void {
  setBackgroundHold(null);
}

let isAway = false;
const awayListeners = new Set<() => void>();

/** The app is in the background, or about to tell the engine so. */
export const isAppAway = (): boolean => isAway;

/**
 * Hears the app leave right before the engine does, and come back right after. A
 * hold set in here is in place when the engine asks whether to stop, so nothing
 * that may carry on is torn down first.
 */
export function onAppAway(listener: () => void): () => void {
  awayListeners.add(listener);
  return () => {
    awayListeners.delete(listener);
  };
}

function tellAway(): void {
  for (const listener of awayListeners) {
    try {
      listener();
    } catch {
      // A broken listener must never keep the engine from hearing that the app left.
    }
  }
}

/** The app went to the background, or came back. */
export function trackAppAway(isAwayNow: boolean): void {
  if (!isAwayNow) {
    // First, so what ran in the background until now still counts as held.
    setBackgrounded(false);
  }
  isAway = isAwayNow;
  tellAway();
  if (isAwayNow) {
    setBackgrounded(true);
  }
}
