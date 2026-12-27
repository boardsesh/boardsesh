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

/** What a question in SQL needs to know of it. Between unknown times nothing was filmed there either. */
export const windowOf = ({ id, startedAt, endedAt }: ReviewSession): (string | number | null)[] => [
  id,
  startedAt === null ? null : startedAt - sessionMargin,
  endedAt === null ? null : endedAt + sessionMargin,
];

/**
 * The same about a saved video, in SQL: filed under one of its logs, or filmed while it was on. An explicit session
 * takes precedence even when two recording windows overlap. Every count and every list of a session goes by this.
 */
export const savedInSession = (session: ReviewSession) => ({
  where: "COALESCE(json_extract(payload,'$.sessionId')=?, filmed BETWEEN ? AND ?)",
  params: windowOf(session),
});

/** A video without a recording time counts for the session it was imported from. */
export function belongsTo(session: ReviewSession, { id, filmedMs }: { id: string; filmedMs: number | null }) {
  return filmedMs === null ? !!broughtIn.get(session.id)?.has(id) : filmedDuring(session, filmedMs);
}
