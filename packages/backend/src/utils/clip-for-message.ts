/** Room for a uuid or a session id. */
const MAX_CLIPPED_LENGTH = 64;

/**
 * Line breaks and control characters, so what is left is one line, and half an
 * emoji (`Cs`), which is what a cut can leave.
 */
const GAPS = /[\s\p{Cc}\p{Cs}]+/gu;

/**
 * What an error message repeats of something a client sent: its start, on one
 * line. Messages go to logs, to Sentry and back to the client, and the start is
 * enough to see what went wrong. Use it for text that no schema has checked.
 */
export function clipForMessage(sent: string, maxLength = MAX_CLIPPED_LENGTH): string {
  const start = sent.slice(0, maxLength).replace(GAPS, ' ');
  return sent.length > maxLength ? `${start}…` : start;
}
