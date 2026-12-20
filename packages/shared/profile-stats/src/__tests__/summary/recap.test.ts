import { describe, expect, it } from 'vitest';
import type { ProfileTickFact } from '../../summary/facts';
import { buildRecap, RECAP_MIN_SENDS } from '../../summary/recap';
import { decemberSends, fact, prepare, utc } from './fixtures';

function recapOf(facts: readonly ProfileTickFact[], month: string = '2026-12') {
  return buildRecap({ month, monthTicks: prepare(facts).filter((tick) => tick.month === month) });
}

/** `count` distinct climbs sent in one session on `day` of `month` 2026. */
function sendsOn(month: number, day: number, count: number, sessionId: string): ProfileTickFact[] {
  return Array.from({ length: count }, (_, index) =>
    fact({ sessionId, climbUuid: `${sessionId}-${index}`, difficulty: 16, climbedAt: utc(2026, month, day, 7, index) }),
  );
}

describe('buildRecap', () => {
  it.each([
    [1, 'soFar'],
    [RECAP_MIN_SENDS - 1, 'soFar'],
    [RECAP_MIN_SENDS, 'full'],
    [RECAP_MIN_SENDS + 5, 'full'],
  ])('a month with %i sends makes a %s recap of its own sends', (sends, expectedKind) => {
    // Last month's sends never count towards this one.
    const recap = recapOf([...sendsOn(11, 20, 12, 'sess-nov'), ...decemberSends(sends)]);
    expect(recap).toMatchObject({ kind: expectedKind, totals: { sends } });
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

  describe('a short month in a long logbook', () => {
    // 50 sends either side of November, harder than anything in it, and 3 November sends.
    const hardSends = (month: number, sessionId: string) =>
      Array.from({ length: 25 }, (_, index) =>
        fact({
          sessionId,
          climbUuid: `${sessionId}-${index}`,
          difficulty: 28,
          climbedAt: utc(2026, month, 5, 7, index),
        }),
      );
    const facts = [
      ...hardSends(10, 'sess-oct'),
      fact({ sessionId: 'sess-nov-a', climbUuid: 'nov-1', difficulty: 16, climbedAt: utc(2026, 11, 4, 7) }),
      fact({
        sessionId: 'sess-nov-a',
        climbUuid: 'nov-2',
        difficulty: 18,
        status: 'flash',
        climbedAt: utc(2026, 11, 4, 8),
      }),
      fact({ climbUuid: 'nov-project', status: 'attempt', climbedAt: utc(2026, 11, 12, 7) }),
      fact({ sessionId: 'sess-nov-b', climbUuid: 'nov-3', difficulty: 20, climbedAt: utc(2026, 11, 18, 7) }),
      ...hardSends(12, 'sess-dec'),
    ];
    const recap = recapOf(facts, '2026-11');

    it('is a short recap of that month', () => {
      expect(recap).toMatchObject({ month: '2026-11', kind: 'soFar' });
    });

    it('counts only that month', () => {
      expect(recap?.totals).toEqual({
        ticks: 4,
        sends: 3,
        flashes: 1,
        sessions: 3,
        climbingDays: 3,
        hardest: { difficulty: 20, boardType: 'kilter' },
        hasImportedTicks: false,
      });
    });

    it('lists only that month’s sessions and tiles, the attempt-only evening included', () => {
      expect(recap?.sessions.map((session) => [session.key, session.date, session.tiles.length])).toEqual([
        ['session:sess-nov-a', '2026-11-04', 2],
        ['day:2026-11-12', '2026-11-12', 0],
        ['session:sess-nov-b', '2026-11-18', 1],
      ]);
    });

    it('puts forward that month’s top send and grades, never a harder one from another month', () => {
      expect(recap?.topSend).toMatchObject({ climbUuid: 'nov-3', difficulty: 20 });
      expect(recap?.grades.map((row) => row.difficulty)).toEqual([20, 18, 16]);
    });
  });

  it('is null for a month with no sends, whatever the rest of the logbook holds', () => {
    expect(recapOf(sendsOn(10, 5, 30, 'sess-oct'))).toBeNull();
  });
});
