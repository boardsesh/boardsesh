import { describe, expect, it } from 'vitest';
import type { ProfileTickFact } from '../../summary/facts';
import { buildRecap, RECAP_MIN_SENDS, RECAP_SO_FAR_MAX_TILES } from '../../summary/recap';
import { decemberSends, fact, prepare, utc } from './fixtures';

function recapOf(facts: readonly ProfileTickFact[], month: string = '2026-12') {
  const allTimeTicks = prepare(facts);
  return buildRecap({ month, monthTicks: allTimeTicks.filter((tick) => tick.month === month), allTimeTicks });
}

/** `count` distinct climbs sent in one session on `day` of `month` 2026. */
function sendsOn(month: number, day: number, count: number, sessionId: string): ProfileTickFact[] {
  return Array.from({ length: count }, (_, index) =>
    fact({ sessionId, climbUuid: `${sessionId}-${index}`, difficulty: 16, climbedAt: utc(2026, month, day, 7, index) }),
  );
}

describe('buildRecap', () => {
  it.each([
    [RECAP_MIN_SENDS - 1, 'soFar'],
    [RECAP_MIN_SENDS, 'full'],
    [RECAP_MIN_SENDS + 5, 'full'],
  ])('a month with %i sends makes a %s recap', (sends, expectedKind) => {
    expect(recapOf(decemberSends(sends))?.kind).toBe(expectedKind);
  });

  it.each([
    ['no ticks', []],
    ['attempts only', [fact({ status: 'attempt', climbedAt: utc(2026, 12, 3, 7) })]],
  ])('is null with %s', (_label, facts) => {
    expect(recapOf(facts)).toBeNull();
  });

  describe('a full month', () => {
    const facts = [
      ...decemberSends(10, 2, 'sess-a'),
      // An evening of attempts with no session id: its own session, no tiles.
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 4, 7) }),
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 4, 7, 30) }),
      // A repeat of an earlier climb, regraded harder, and one new flash.
      fact({ sessionId: 'sess-b', climbUuid: 'dec-2-1', difficulty: 26, climbedAt: utc(2026, 12, 6, 7) }),
      fact({ sessionId: 'sess-b', climbUuid: 'new', difficulty: 20, status: 'flash', climbedAt: utc(2026, 12, 6, 8) }),
      // Last month's sends stay out of this month's recap.
      ...sendsOn(11, 20, 5, 'sess-nov'),
    ];
    const recap = recapOf(facts);

    it('lists every session of the month in date order, attempts-only ones included', () => {
      expect(
        recap?.sessions.map((session) => [session.key, session.date, session.ticks, session.tiles.length]),
      ).toEqual([
        ['session:sess-a', '2026-12-02', 10, 10],
        ['day:2026-12-04', '2026-12-04', 2, 0],
        ['session:sess-b', '2026-12-06', 2, 1],
      ]);
      expect(recap?.sessions[0].startedAt).toBe('2026-12-02T07:00:00.000Z');
    });

    it('lays one tile per distinct climb, in the session of its first send, so tiles add up to sends', () => {
      const tiles = recap?.sessions.flatMap((session) => session.tiles) ?? [];
      expect(tiles).toHaveLength(11);
      expect(recap?.totals.sends).toBe(11);
      // dec-2-1 was first sent in sess-a; its tile carries the harder regrade.
      expect(recap?.sessions[0].tiles[1]).toEqual({ difficulty: 26, status: 'send', boardType: 'kilter' });
      expect(recap?.sessions[2].tiles).toEqual([{ difficulty: 20, status: 'flash', boardType: 'kilter' }]);
    });

    it('carries the month totals, grades and top send', () => {
      expect(recap).toMatchObject({
        month: '2026-12',
        kind: 'full',
        totals: { ticks: 14, sends: 11, flashes: 5, sessions: 3, hardest: { difficulty: 26 } },
        topSend: { climbUuid: 'dec-2-1', difficulty: 26 },
      });
      expect(recap?.grades[0]).toEqual({ difficulty: 26, boardType: 'kilter', sends: 1, flashes: 0 });
    });
  });

  describe('a thin month', () => {
    const facts = [...sendsOn(10, 5, 10, 'sess-oct'), ...sendsOn(11, 5, 20, 'sess-nov'), ...decemberSends(2)];
    const recap = recapOf(facts);

    it(`shows the latest ${RECAP_SO_FAR_MAX_TILES} sends of all time, in the sessions that hold them`, () => {
      expect(recap?.kind).toBe('soFar');
      expect(recap?.sessions.map((session) => [session.key, session.ticks, session.tiles.length])).toEqual([
        ['session:sess-oct', 10, 2],
        ['session:sess-nov', 20, 20],
        ['session:sess-dec', 2, 2],
      ]);
    });

    it('counts all time, so the pages agree with each other', () => {
      expect(recap).toMatchObject({ month: '2026-12', totals: { sends: 32, sessions: 3 } });
    });
  });

  it('still makes a "so far" recap for a month with no sends at all', () => {
    const recap = recapOf(sendsOn(10, 5, 3, 'sess-oct'));
    expect(recap).toMatchObject({ month: '2026-12', kind: 'soFar', totals: { sends: 3 } });
    expect(recap?.sessions).toHaveLength(1);
  });
});
