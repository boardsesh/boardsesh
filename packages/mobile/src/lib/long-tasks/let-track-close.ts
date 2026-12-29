import { isLongTasksOn } from './long-tasks-flag';

/** Long enough to see the track reach its end before the next screen comes. */
export const TRACK_CLOSES_MS = 450;

/**
 * Waits until the page of a finished task had time to show that it is. Ends at once when `signal` is aborted: look at
 * the signal after it. With the `long-tasks` flag off there is no such page, and nothing waits.
 */
export async function letTrackClose(signal: AbortSignal): Promise<void> {
  if (!isLongTasksOn() || signal.aborted) {
    return;
  }
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, TRACK_CLOSES_MS);
    signal.addEventListener('abort', done);
  });
}
