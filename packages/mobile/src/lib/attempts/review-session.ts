/** The session a review was opened from. Kept in memory and never sent anywhere. */
export type ReviewSession = { id: string; startedAt: number | null; endedAt: number | null };

/** Warming up before the first log, or filming one more after the last. */
export const sessionMargin = 45 * 60_000;

/** Nothing was filmed between unknown times, and then only the session's own logs decide. */
export function filmedDuring({ startedAt, endedAt }: ReviewSession, filmedMs: number | null) {
  return (
    filmedMs !== null &&
    startedAt !== null &&
    endedAt !== null &&
    filmedMs >= startedAt - sessionMargin &&
    filmedMs <= endedAt + sessionMargin
  );
}
