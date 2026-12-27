/** The session a review was opened from. Its times stay in memory and are never sent anywhere. */
export type ReviewSession = { id: string; startedAt: number | null; endedAt: number | null };

/**
 * Videos that were imported from a session's page, and which session that was. In memory until they are sorted. Only
 * for one without a recording time does saving it write this down.
 */
const broughtIn = new Map<string, string>();
export function bringInto(sessionId: string, clipId: string) {
  broughtIn.set(clipId, sessionId);
}
export const sessionItCameFrom = (clipId: string): string | null => broughtIn.get(clipId) ?? null;
export const broughtInto = (sessionId: string): readonly string[] =>
  [...broughtIn].flatMap(([clipId, session]) => (session === sessionId ? clipId : []));
/** A part cut from a video belongs where that video does. */
export function bringAlong(originalId: string, partId: string) {
  const sessionId = sessionItCameFrom(originalId);
  if (sessionId !== null) {
    bringInto(sessionId, partId);
  }
}

/** Of a saved video, in SQL. */
export const isUndated = "json_type(payload,'$.undated') IS NOT NULL";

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
 * The same about a saved video, in SQL: filed under one of its logs, or filmed while it was on. One without a recording
 * time was imported from it, and when that was says nothing. An explicit session takes precedence even when two
 * recording windows overlap. Every count and every list of a session goes by this.
 */
export const savedInSession = (session: ReviewSession) => ({
  where: `COALESCE(json_extract(payload,'$.sessionId')=?, CASE WHEN ${isUndated}
    THEN json_extract(payload,'$.undated.sessionId')=? ELSE filmed BETWEEN ? AND ? END)`,
  params: [session.id, ...windowOf(session)],
});

/** A video without a recording time counts for the session it was imported from. */
export function belongsTo(session: ReviewSession, { id, filmedMs }: { id: string; filmedMs: number | null }) {
  return filmedMs === null ? sessionItCameFrom(id) === session.id : filmedDuring(session, filmedMs);
}
