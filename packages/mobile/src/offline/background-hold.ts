// Lets a board download the climber started keep going while the phone is locked.
//
// Only for a download a person started, and only while an OS task keeps the
// process running for it: set the hold once the task is running, and release it
// the moment the task ends, synchronously in its expiry handler. Never for
// automatic sync. The rules and the expiry order are in docs/data/offline-sync.md
// ("Background hold").
//
// Nothing calls this yet, so the engine stops in the background as it always has.
import { setBackgroundHold } from '@boardsesh/offline-sync';

/** Hold these boards ("boardType:layoutId:sizeId"). Replaces the previous hold; an empty list releases it. */
export function holdDownloadsInBackground(scopeKeys: Iterable<string>): void {
  setBackgroundHold(new Set(scopeKeys));
}

/** End the hold. In the background, every guard in the engine reads "stop" by the time this returns. */
export function releaseBackgroundHold(): void {
  setBackgroundHold(null);
}
