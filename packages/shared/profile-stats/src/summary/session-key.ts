import type { ProfileTickFact } from './facts';

// THE session grouping rule for the Profile summary, its share card and the
// logbook. One rule, one function: totals, the monthly recap and the logbook's
// session headers all call this, so a climber never sees "3 sessions" over a
// recap with four.
//
// A tick belongs to its recorded session (`sessionId`: explicit, or inferred by
// the server since #2663), else to a separately carried inferred session, else
// to its LOCAL calendar day — the day-scoped convention `deriveAngleLifetimeStats`
// and the Home week card use for ticks the server has not grouped yet.

export type SessionKeySource = Pick<ProfileTickFact, 'sessionId'> & {
  inferredSessionId?: string | null;
};

function presentId(id: string | null | undefined): string | null {
  return id && id.trim() !== '' ? id : null;
}

/**
 * `session:<id>` for a recorded or inferred session (both are `board_sessions`
 * ids, so they share one namespace), else `day:<YYYY-MM-DD>` for the tick's
 * local day. `localDate` is the tick's day in the viewer's zone (`tickLocalDate`).
 */
export function sessionKeyOf(source: SessionKeySource, localDate: string): string {
  const sessionId = presentId(source.sessionId) ?? presentId(source.inferredSessionId);
  return sessionId ? `session:${sessionId}` : `day:${localDate}`;
}
