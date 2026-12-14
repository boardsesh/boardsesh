import { describe, expect, it } from 'vitest';
import { sessionKeyOf, type SessionKeySource } from '../../summary/session-key';
import { buildTotals } from '../../summary/totals';
import { fact, LOS_ANGELES, prepare, SYDNEY } from './fixtures';

describe('sessionKeyOf', () => {
  it.each<[string, SessionKeySource, string]>([
    ['a recorded session', { sessionId: 'sess-1' }, 'session:sess-1'],
    ['a recorded session over an inferred one', { sessionId: 'sess-1', inferredSessionId: 'inf-1' }, 'session:sess-1'],
    ['an inferred session', { sessionId: null, inferredSessionId: 'inf-1' }, 'session:inf-1'],
    ['no session', { sessionId: null, inferredSessionId: null }, 'day:2026-12-03'],
    ['no session, no inferred field', { sessionId: null }, 'day:2026-12-03'],
    ['a blank session id', { sessionId: '', inferredSessionId: '  ' }, 'day:2026-12-03'],
  ])('%s', (_label, source, expected) => {
    expect(sessionKeyOf(source, '2026-12-03')).toBe(expected);
  });
});

describe('ticks without a session id', () => {
  const instants = ['2026-12-04T04:00:00Z', '2026-12-04T07:30:00Z', '2026-12-04T08:30:00Z'];
  const ticks = instants.map((climbedAt) => fact({ climbedAt }));

  it('make one session per LOCAL day', () => {
    // Los Angeles: 20:00 and 23:30 on 3 December, then 00:30 on 4 December.
    expect(prepare(ticks, LOS_ANGELES).map((tick) => tick.sessionKey)).toEqual([
      'day:2026-12-03',
      'day:2026-12-03',
      'day:2026-12-04',
    ]);
    expect(buildTotals(prepare(ticks, LOS_ANGELES)).sessions).toBe(2);
  });

  it('follow the viewer zone, so Sydney sees one day', () => {
    // Sydney: 15:00, 18:30 and 19:30 on 4 December.
    expect(new Set(prepare(ticks, SYDNEY).map((tick) => tick.sessionKey))).toEqual(new Set(['day:2026-12-04']));
    expect(buildTotals(prepare(ticks, SYDNEY)).sessions).toBe(1);
  });

  it('stay one session across midnight when the server grouped them', () => {
    const grouped = instants.map((climbedAt) => fact({ climbedAt, sessionId: 'late-night' }));
    expect(buildTotals(prepare(grouped, LOS_ANGELES)).sessions).toBe(1);
  });
});
