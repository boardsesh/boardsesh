// Waits for a piece of work for at most a while, and never fails. Used before the app lets the system's task go: a
// message on its way to the phone (`getPermissionsAsync`, then the notification) must not be cut off by iOS
// suspending the app, but a phone that never answers must not keep the task either.

/** How long a message at the end of a run may hold the task. */
export const NOTICE_MS = 3000;

/** `work` may be a plain value too (a listener that sends nothing): that settles at once. */
export function settleWithin(work: unknown, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    Promise.resolve(work).then(done, done);
  });
}
