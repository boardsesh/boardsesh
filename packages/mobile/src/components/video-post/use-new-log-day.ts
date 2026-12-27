import { nowMs } from '../../lib/clock';
import { useSessionSummary } from '../../lib/graphql/hooks';
import type { VideoDraft } from './open-post-video';

/** When a video was filmed, or what else is known of that. */
export type Filmed = Pick<VideoDraft, 'filmedMs' | 'undated'>;

/** What the server says of a session. Null when the session is gone, undefined while nobody has answered. */
type Session = ReturnType<typeof useSessionSummary>['data'];

/** When a session started, and never tomorrow by a clock that is off. Null when nobody knows. */
export function startOf(session: Session, now = nowMs()): number | null {
  const startedMs = Date.parse(session?.startedAt ?? '');
  return Number.isNaN(startedMs) ? null : Math.min(startedMs, now);
}

/** When the climb in the video was climbed. A phone whose clock was off while filming can say tomorrow. */
export const climbedAtOf = (filmedMs: number | null, now: number) =>
  new Date(Math.min(filmedMs ?? now, now)).toISOString();

/**
 * What a new log for this video would say about when that was. A video without a filming time brings the day of the
 * session it was imported for, and never a time. `climbedAt` is null until that day is known.
 */
export function useNewLogDay({ filmedMs, undated }: Filmed, now: number) {
  const sessionId = undated?.sessionId ?? null;
  const { data: session } = useSessionSummary(sessionId);
  if (sessionId !== null && session === undefined) {
    return { climbedAt: null, isDayOnly: true };
  }
  const startedMs = startOf(session, now);
  return { climbedAt: climbedAtOf(startedMs ?? filmedMs, now), isDayOnly: startedMs !== null };
}
