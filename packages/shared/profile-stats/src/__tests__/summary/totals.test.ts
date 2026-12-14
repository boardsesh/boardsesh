import { describe, expect, it } from 'vitest';
import { buildAngleCounts, buildBoardCounts, buildTotals, hardestSendOf } from '../../summary/totals';
import { establishedClimber, fact, prepare, typicalClimber, utc } from './fixtures';

const at = (day: number, minute: number = 0) => utc(2026, 12, day, 7, minute);

describe('buildTotals', () => {
  it.each([
    [
      'the typical climber',
      typicalClimber(),
      {
        ticks: 11,
        sends: 6,
        flashes: 2,
        sessions: 2,
        climbingDays: 2,
        hardest: { difficulty: 20, boardType: 'kilter' },
        hasImportedTicks: false,
      },
    ],
    [
      'the established climber',
      establishedClimber(),
      {
        ticks: 220,
        sends: 154,
        flashes: 22,
        sessions: 22,
        climbingDays: 22,
        hardest: { difficulty: 26, boardType: 'kilter' },
        hasImportedTicks: false,
      },
    ],
    [
      'no ticks',
      [],
      { ticks: 0, sends: 0, flashes: 0, sessions: 0, climbingDays: 0, hardest: null, hasImportedTicks: false },
    ],
    [
      'attempts only',
      [
        fact({ status: 'attempt', climbedAt: at(1) }),
        fact({ status: 'attempt', climbedAt: at(1, 5) }),
        fact({ status: 'attempt', climbedAt: at(4) }),
      ],
      { ticks: 3, sends: 0, flashes: 0, sessions: 2, climbingDays: 2, hardest: null, hasImportedTicks: false },
    ],
  ])('totals %s', (_label, facts, expected) => {
    expect(buildTotals(prepare(facts))).toEqual(expected);
  });

  it('counts a repeated climb as one send, and a flash once', () => {
    const facts = [
      fact({ status: 'flash', climbedAt: at(1) }),
      fact({ climbedAt: at(2) }),
      fact({ angle: 45, climbedAt: at(3) }),
    ];
    expect(buildTotals(prepare(facts))).toMatchObject({ sends: 1, flashes: 1, sessions: 3 });
  });

  it('counts ungraded sends without giving them a hardest grade', () => {
    expect(buildTotals(prepare([fact({ difficulty: null, climbedAt: at(1) })]))).toMatchObject({
      sends: 1,
      hardest: null,
    });
  });

  it.each(['aurora_pull', 'kilter_pull', 'json_import', 'moonboard_import'] as const)(
    'flags imported ticks from %s',
    (origin) => {
      const facts = [fact({ climbedAt: at(1) }), fact({ origin, climbUuid: 'imported', climbedAt: at(2) })];
      expect(buildTotals(prepare(facts)).hasImportedTicks).toBe(true);
    },
  );
});

describe('hardestSendOf', () => {
  it('takes the latest hardest send, and its board for the label', () => {
    const facts = [
      fact({ boardType: 'kilter', difficulty: 18, climbedAt: at(1) }),
      fact({ boardType: 'tension', climbUuid: 'tb', difficulty: 18, climbedAt: at(2) }),
      fact({ boardType: 'kilter', climbUuid: 'easier', difficulty: 14, climbedAt: at(3) }),
      fact({ boardType: 'kilter', climbUuid: 'tried', difficulty: 30, status: 'attempt', climbedAt: at(4) }),
    ];
    expect(hardestSendOf(prepare(facts))).toEqual({ difficulty: 18, boardType: 'tension' });
  });

  it('ranks a Kilter 6a (V3) above a later MoonBoard 6A (V2) at the same id', () => {
    const facts = [
      fact({ boardType: 'kilter', difficulty: 16, climbedAt: at(1) }),
      fact({ boardType: 'moonboard', climbUuid: 'mb', difficulty: 16, climbedAt: at(2) }),
    ];
    expect(hardestSendOf(prepare(facts))).toEqual({ difficulty: 16, boardType: 'kilter' });
    // A harder id still wins on MoonBoard: its 6A+ (17) is above the Kilter 6a.
    const harder = [...facts, fact({ boardType: 'moonboard', climbUuid: 'mb2', difficulty: 17, climbedAt: at(0) })];
    expect(hardestSendOf(prepare(harder))).toEqual({ difficulty: 17, boardType: 'moonboard' });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('reads a %s grade as ungraded', (difficulty) => {
    const facts = [
      fact({ climbUuid: 'broken', difficulty, climbedAt: at(1) }),
      fact({ climbUuid: 'graded', difficulty: 22, climbedAt: at(2) }),
      fact({ climbUuid: 'broken-later', difficulty, climbedAt: at(3) }),
    ];
    const ticks = prepare(facts);
    expect(hardestSendOf(ticks)).toEqual({ difficulty: 22, boardType: 'kilter' });
    expect(buildTotals(ticks)).toMatchObject({ sends: 3, hardest: { difficulty: 22 } });
  });
});

describe('buildBoardCounts', () => {
  it('counts sends and ticks per board and layout, in the profile layout order', () => {
    const facts = [
      fact({ boardType: 'tension', layoutId: 10, climbedAt: at(1) }),
      fact({ boardType: 'kilter', layoutId: 8, climbUuid: 'k8', climbedAt: at(1, 1) }),
      fact({ boardType: 'kilter', layoutId: 1, climbUuid: 'k1', climbedAt: at(1, 2) }),
      fact({ boardType: 'kilter', layoutId: 1, climbUuid: 'k1', climbedAt: at(1, 3) }),
      fact({ boardType: 'kilter', layoutId: 1, climbUuid: 'k1-try', status: 'attempt', climbedAt: at(1, 4) }),
      fact({ boardType: 'moonboard', layoutId: null, climbUuid: 'mb', climbedAt: at(1, 5) }),
    ];
    expect(buildBoardCounts(prepare(facts))).toEqual([
      { boardType: 'kilter', layoutId: 1, sends: 1, ticks: 3 },
      { boardType: 'kilter', layoutId: 8, sends: 1, ticks: 1 },
      { boardType: 'tension', layoutId: 10, sends: 1, ticks: 1 },
      { boardType: 'moonboard', layoutId: null, sends: 1, ticks: 1 },
    ]);
  });

  it('is empty without ticks', () => {
    expect(buildBoardCounts([])).toEqual([]);
  });
});

describe('buildAngleCounts', () => {
  it('counts per angle, shallowest first; a climb sent at two angles counts at both', () => {
    const facts = [
      fact({ angle: 45, climbedAt: at(1) }),
      fact({ angle: 40, climbedAt: at(2) }),
      fact({ angle: 40, climbedAt: at(3) }),
      fact({ angle: 40, climbUuid: 'tried', status: 'attempt', climbedAt: at(4) }),
      fact({ angle: 25, climbUuid: 'warm-up', climbedAt: at(5) }),
    ];
    expect(buildAngleCounts(prepare(facts))).toEqual([
      { angle: 25, sends: 1, ticks: 1 },
      { angle: 40, sends: 1, ticks: 3 },
      { angle: 45, sends: 1, ticks: 1 },
    ]);
  });
});
