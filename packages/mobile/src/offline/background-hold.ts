// Lets a board download the climber started keep going while the phone is locked.
//
// Only for a download a person started, and only while an OS task keeps the
// process running for it: set the hold once the task is running, and release it
// the moment the task ends, synchronously in its expiry handler. Never for
// automatic sync. The rules and the expiry order are in docs/data/offline-sync.md
// ("Background hold").
//
// Nothing calls this yet, so the engine stops in the background as it always has.
import { offlineBoardKeyForBoard, setBackgroundHold, type OfflineBoardLike } from '@boardsesh/offline-sync';

/**
 * Hold these boards. Replaces the previous hold; an empty list releases it.
 *
 * Takes boards, not keys: a key built differently from the ones in
 * `syncEnabledBoards` would match nothing, and the download would just pause.
 *
 * With the app already in the background, call this only once the system task is
 * confirmed running: it lets a sync that was stopping carry on.
 *
 * You own the release on every way out: completion, expiry, service timeout,
 * sign-out and board removal.
 */
export function holdDownloadsInBackground(boards: readonly OfflineBoardLike[]): void {
  setBackgroundHold(new Set(boards.map(offlineBoardKeyForBoard)));
}

/** End the hold. In the background, every guard in the engine reads "stop" by the time this returns. */
export function releaseBackgroundHold(): void {
  setBackgroundHold(null);
}
