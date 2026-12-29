// The climber paused posting with the button on the system's notification (Android, `long-tasks` flag). The upload
// queue then treats the phone as away (`phone-state.ts`): it stops where it is, keeps what the server has, and goes on
// from there. In memory only, so it never outlives the app. A copy that is being made is finished first, with the app
// kept running for that one alone, and then waits.
//
// Coming back to the app, or doing something with a post, lifts it (`long-tasks/background/video-post-kind.ts`).

import { isCutting, subscribeCutting } from './cutting';

const listeners = new Set<() => void>();
let isPaused = false;
/** Set while the copy from before the pause is still made. */
let stopFollowingCopy: (() => void) | null = null;

const tell = () => listeners.forEach((listener) => listener());
const letCopyGo = () => {
  stopFollowingCopy?.();
  stopFollowingCopy = null;
};
const followCopy = () =>
  subscribeCutting(() => {
    if (!isCutting()) {
      letCopyGo();
      tell();
    }
  });

const change = (next: boolean) => {
  if (next !== isPaused) {
    isPaused = next;
    letCopyGo();
    if (next && isCutting()) {
      stopFollowingCopy = followCopy();
    }
    tell();
  }
};

export const postingPause = {
  isOn: () => isPaused,
  /** The copy that was being made when they paused is not done yet. The next one doesn't count. */
  isFinishingCopy: () => stopFollowingCopy !== null,
  start: () => change(true),
  lift: () => change(false),
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
