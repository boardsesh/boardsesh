// How long an upload waits before it tries again, for every way a video goes up. The native uploader gets its table
// from here with each video, so nothing on that side has numbers of its own.

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** After this many goes in a row without a single part landing, the climber is told. */
export const RETRY_AFTER = [1, 3, 8, 20, 45, 60].map((seconds) => seconds * SECOND);

/**
 * With the app closed there is nobody to tell and no Try again, so the native uploader goes on more and more slowly.
 * The last one repeats until the links run out, which is within a day.
 */
export const NATIVE_RETRY_AFTER = [...RETRY_AFTER, ...[5, 15, 30, 60].map((minutes) => minutes * MINUTE)];
