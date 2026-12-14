import { describe, expect, it } from 'vitest';
import { tickTimeMs } from '../../format-tick-time';
import { buildProfileSummary } from '../../summary/build-profile-summary';
import { createLocalCalendar, tickLocalDate } from '../../summary/month-bucket';
import { sessionKeyOf } from '../../summary/session-key';
import { decemberSends, fact, LOS_ANGELES, NOW, utc } from './fixtures';

// The contract the Profile redesign rests on: the session count in the totals,
// the sessions in the recap and the logbook's grouping by `sessionKeyOf` are
// one number. Built in Los Angeles so local days differ from UTC days.

const facts = [
  // A recorded session on 2 December: ten sends, enough for a full recap.
  ...decemberSends(10, 2, 'sess-recorded'),
  // No session id on 4 December: one session for the local day.
  fact({ climbUuid: 'loose-1', climbedAt: utc(2026, 12, 4, 20) }),
  fact({ climbUuid: 'loose-2', climbedAt: utc(2026, 12, 4, 21) }),
  // No session id, attempts only, 23:30 and 23:50 on 6 December local time
  // (already the 7th in UTC): still one session, on the 6th.
  fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 7, 7, 30) }),
  fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 7, 7, 50) }),
  // A server-inferred session that runs past local midnight on 9 to 10 December.
  fact({ climbUuid: 'late-1', sessionId: 'sess-inferred', climbedAt: utc(2026, 12, 10, 7, 30) }),
  fact({ climbUuid: 'late-2', sessionId: 'sess-inferred', climbedAt: utc(2026, 12, 10, 8, 30) }),
  // November, outside the month.
  fact({ climbUuid: 'november', climbedAt: utc(2026, 11, 20, 20) }),
];

describe('session contract', () => {
  it('counts the same sessions in totals, in the recap and by session key', () => {
    const summary = buildProfileSummary({
      facts,
      scope: { period: 'month', month: '2026-12' },
      timeZone: LOS_ANGELES,
      now: NOW,
      perspective: 'self',
    });
    const calendar = createLocalCalendar(LOS_ANGELES);
    const decemberKeys = new Set<string>();
    for (const tickFact of facts) {
      const date = tickLocalDate(tickFact, tickTimeMs(tickFact.climbedAt), calendar);
      if (date.startsWith('2026-12')) {
        decemberKeys.add(sessionKeyOf(tickFact, date));
      }
    }

    expect(decemberKeys).toEqual(
      new Set(['session:sess-recorded', 'day:2026-12-04', 'day:2026-12-06', 'session:sess-inferred']),
    );
    expect(summary.recap?.kind).toBe('full');
    expect(summary.totals.sessions).toBe(decemberKeys.size);
    expect(summary.recap?.sessions).toHaveLength(decemberKeys.size);
    expect(summary.recap?.totals.sessions).toBe(decemberKeys.size);
    expect(new Set(summary.recap?.sessions.map((session) => session.key))).toEqual(decemberKeys);

    // And one tile per send.
    const tiles = summary.recap?.sessions.reduce((count, session) => count + session.tiles.length, 0);
    expect(tiles).toBe(summary.totals.sends);
    expect(summary.totals.sends).toBe(14);
  });
});
