/** The session a review was opened from. Kept in memory and never sent anywhere. */
export type ReviewSession = { id: string; startedAt: number | null; endedAt: number | null };

/** Imported from a session's page, by session. In memory only, like the session itself. */
const broughtIn = new Map<string, Set<string>>();
export function bringInto(sessionId: string, clipId: string) {
  broughtIn.set(sessionId, (broughtIn.get(sessionId) ?? new Set()).add(clipId));
}
export const broughtInto = (sessionId: string): readonly string[] => [...(broughtIn.get(sessionId) ?? [])];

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

/** A video without a recording time counts for the session it was imported from. */
export function belongsTo(session: ReviewSession, { id, filmedMs }: { id: string; filmedMs: number | null }) {
  return filmedMs === null ? !!broughtIn.get(session.id)?.has(id) : filmedDuring(session, filmedMs);
}
