import { describe, expect, it } from 'vitest';
import { buildTopSends, TOP_SENDS_LIMIT } from '../../summary/top-sends';
import { establishedClimber, fact, prepare, typicalClimber, utc } from './fixtures';

const at = (day: number, minute: number = 0) => utc(2026, 12, day, 7, minute);

describe('buildTopSends', () => {
  it('orders the typical climber hardest first, the most recent first within a grade', () => {
    const topSends = buildTopSends(prepare(typicalClimber()));
    expect(topSends.map((send) => [send.climbName, send.difficulty, send.status])).toEqual([
      ['E', 20, 'send'],
      ['F', 18, 'send'],
      ['D', 18, 'flash'],
      ['C', 18, 'send'],
      // A was flashed on the 3rd and repeated on the 10th: the repeat is shown, still a flash.
      ['A', 16, 'flash'],
      ['B', 16, 'send'],
    ]);
    expect(topSends[4].date).toBe('2026-12-10');
  });

  it(`stops at ${TOP_SENDS_LIMIT} for the established climber, all at the top grade`, () => {
    const topSends = buildTopSends(prepare(establishedClimber()));
    expect(topSends).toHaveLength(TOP_SENDS_LIMIT);
    expect(new Set(topSends.map((send) => send.difficulty))).toEqual(new Set([26]));
    const sendTimes = topSends.map((send) => send.climbedAt);
    expect(sendTimes).toEqual([...sendTimes].sort().reverse());
  });

  it('takes a smaller limit', () => {
    expect(buildTopSends(prepare(typicalClimber()), 2).map((send) => send.climbName)).toEqual(['E', 'F']);
    expect(buildTopSends(prepare(typicalClimber()), 0)).toEqual([]);
  });

  it('keeps one entry per climb and angle: each angle is its own board render', () => {
    const facts = [
      fact({ angle: 40, difficulty: 20, climbedAt: at(1) }),
      fact({ angle: 40, difficulty: 20, climbedAt: at(2) }),
      fact({ angle: 45, difficulty: 22, climbedAt: at(3) }),
    ];
    expect(buildTopSends(prepare(facts)).map((send) => [send.angle, send.difficulty, send.date])).toEqual([
      [45, 22, '2026-12-03'],
      [40, 20, '2026-12-02'],
    ]);
  });

  it('shows the hardest send of a climb, the latest on a tie, and its direction', () => {
    const facts = [
      fact({ difficulty: 21, isMirror: true, climbedAt: at(1) }),
      fact({ difficulty: 20, climbedAt: at(5) }),
      fact({ difficulty: 21, isMirror: false, climbedAt: at(3) }),
    ];
    const [shown] = buildTopSends(prepare(facts));
    expect(shown).toMatchObject({ difficulty: 21, isMirror: false, date: '2026-12-03' });
  });

  it('leaves out attempts and ungraded sends', () => {
    const facts = [
      fact({ climbUuid: 'tried', difficulty: 30, status: 'attempt', climbedAt: at(1) }),
      fact({ climbUuid: 'ungraded', difficulty: null, climbedAt: at(2) }),
      fact({ climbUuid: 'sent', difficulty: 18, climbedAt: at(3) }),
    ];
    expect(buildTopSends(prepare(facts)).map((send) => send.climbUuid)).toEqual(['sent']);
  });

  it('puts a Kilter 6a (V3) above a later MoonBoard 6A (V2), and leaves out a NaN grade', () => {
    const facts = [
      fact({ climbUuid: 'kilter-6a', difficulty: 16, climbedAt: at(1) }),
      fact({ boardType: 'moonboard', climbUuid: 'moon-6a', difficulty: 16, climbedAt: at(2) }),
      fact({ climbUuid: 'broken', difficulty: Number.NaN, climbedAt: at(3) }),
    ];
    expect(buildTopSends(prepare(facts)).map((send) => send.climbUuid)).toEqual(['kilter-6a', 'moon-6a']);
  });

  it('breaks a full tie by key, whatever the input order', () => {
    // Same grade, same instant, uuids that differ only in case.
    const facts = [
      fact({ uuid: 't-2', climbUuid: 'ABC', difficulty: 20, climbedAt: at(1) }),
      fact({ uuid: 't-1', climbUuid: 'abc', difficulty: 20, climbedAt: at(1) }),
    ];
    const order = buildTopSends(prepare(facts)).map((send) => send.climbUuid);
    expect(order).toEqual(['ABC', 'abc']);
    expect(buildTopSends(prepare([...facts].reverse())).map((send) => send.climbUuid)).toEqual(order);
  });

  it('carries what a board thumbnail is keyed on, with an ISO instant', () => {
    const facts = [
      fact({
        boardType: 'tension',
        layoutId: 10,
        climbUuid: 'abc',
        climbName: 'Abc',
        angle: 35,
        isMirror: true,
        difficulty: 19,
        status: 'flash',
        climbedAt: '2026-12-03 07:15:00',
      }),
    ];
    expect(buildTopSends(prepare(facts))).toEqual([
      {
        boardType: 'tension',
        layoutId: 10,
        climbUuid: 'abc',
        climbName: 'Abc',
        angle: 35,
        isMirror: true,
        difficulty: 19,
        status: 'flash',
        climbedAt: '2026-12-03T07:15:00.000Z',
        date: '2026-12-03',
      },
    ]);
  });
});
