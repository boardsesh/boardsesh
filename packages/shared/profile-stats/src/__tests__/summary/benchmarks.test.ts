import { describe, expect, it } from 'vitest';
import type { BenchmarkListEntry, BenchmarkSendFact } from '../../summary/benchmark-catalogue';
import { buildProfileBenchmarks, type BuildProfileBenchmarksInput } from '../../summary/benchmarks';

// Benchmark completion: a 40° Kilter list of five V4-ish benchmarks (grade 18),
// three at grade 20, and a 45° list, sent by one climber.

function entry(climbUuid: string, overrides: Partial<BenchmarkListEntry> = {}): BenchmarkListEntry {
  return {
    climbUuid,
    layoutId: 1,
    angle: 40,
    difficulty: 18,
    compatibleSizeIds: [10, 14],
    requiredSetIds: [1, 2],
    ...overrides,
  };
}

let tickNumber = 0;
function send(climbUuid: string, overrides: Partial<BenchmarkSendFact> = {}): BenchmarkSendFact {
  tickNumber += 1;
  return {
    uuid: `tick-${String(tickNumber).padStart(4, '0')}`,
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    status: 'send',
    climbedAt: '2026-03-10T18:00:00.000Z',
    dayPrecision: false,
    reportingDate: null,
    boardId: null,
    ...overrides,
  };
}

const KILTER_LIST: BenchmarkListEntry[] = [
  ...['a', 'b', 'c', 'd', 'e'].map((uuid) => entry(uuid)),
  ...['f', 'g', 'h'].map((uuid) => entry(uuid, { difficulty: 20 })),
  entry('steep', { angle: 45, difficulty: 22 }),
  // Needs a 16x12 (size 14 only) and a third set.
  entry('big-wall', { compatibleSizeIds: [14], requiredSetIds: [1, 2, 3] }),
];

function build(overrides: Partial<BuildProfileBenchmarksInput>) {
  return buildProfileBenchmarks({
    lists: new Map([['kilter', KILTER_LIST]]),
    sends: [],
    fits: new Map(),
    scope: { boardType: null, layoutId: null },
    setup: null,
    period: null,
    timeZone: 'UTC',
    ...overrides,
  });
}

describe('buildProfileBenchmarks', () => {
  it('counts each grade of the default setup, easiest first, against the whole layout list', () => {
    const result = build({ sends: [send('a'), send('b'), send('f')] });
    expect(result.setup).toMatchObject({ boardType: 'kilter', layoutId: 1, angle: 40, done: 3, total: 9 });
    expect(result.setup?.benchmarkTerm).toBe('verified');
    expect(result.grades).toEqual([
      { difficulty: 18, done: 2, total: 6, completedOn: null },
      { difficulty: 20, done: 1, total: 3, completedOn: null },
    ]);
    expect(result.overall).toEqual({ done: 3, total: 9 });
  });

  it('counts a send only at the angle the benchmark is marked at', () => {
    const result = build({ sends: [send('steep', { angle: 40 }), send('a', { angle: 45 })] });
    expect(result.setup).toBeNull();
    expect(result.setups).toEqual([]);
  });

  it('counts attempts as nothing and repeats once, dated by the first send', () => {
    const result = build({
      sends: [
        send('a', { status: 'attempt' as BenchmarkSendFact['status'], climbedAt: '2026-01-01T10:00:00Z' }),
        send('a', { climbedAt: '2026-05-01T10:00:00Z' }),
        send('a', { climbedAt: '2026-04-01T10:00:00Z', status: 'flash' }),
      ],
      period: { kind: 'month', month: '2026-04' },
    });
    expect(result.overall).toEqual({ done: 1, total: 9 });
    expect(result.period?.firstSends).toBe(1);
    expect(result.period?.examples[0]).toMatchObject({ climbUuid: 'a', status: 'flash', date: '2026-04-01' });
  });

  it('ignores sends of climbs that are not on a current list', () => {
    const result = build({ sends: [send('not-a-benchmark'), send('a', { boardType: 'woods' })] });
    expect(result.setups).toEqual([]);
  });

  it('counts for the wall the climber logs on: its size and sets narrow the list', () => {
    const fits = new Map([['kilter\u00001', { sizeId: 10, setIds: [1, 2] }]]);
    const result = build({ sends: [send('a')], fits });
    expect(result.setup).toMatchObject({ sizeId: 10, setIds: [1, 2], total: 8 });
  });

  it('keeps a benchmark sent elsewhere that does not fit the wall, so done never passes total', () => {
    const fits = new Map([['kilter\u00001', { sizeId: 10, setIds: [1, 2] }]]);
    const result = build({ sends: [send('a'), send('big-wall')], fits });
    expect(result.setup).toMatchObject({ done: 2, total: 9 });
  });

  it('marks a grade complete on the date of its last first send', () => {
    const result = build({
      sends: [
        send('f', { climbedAt: '2026-01-05T10:00:00Z' }),
        send('g', { climbedAt: '2026-02-05T10:00:00Z' }),
        send('h', { climbedAt: '2026-03-31T23:30:00Z' }),
      ],
      timeZone: 'Australia/Sydney',
      period: { kind: 'month', month: '2026-04' },
    });
    expect(result.grades.find((row) => row.difficulty === 20)).toEqual({
      difficulty: 20,
      done: 3,
      total: 3,
      // 23:30 UTC on 31 March is 1 April in Sydney.
      completedOn: '2026-04-01',
    });
    expect(result.period).toMatchObject({ month: '2026-04', firstSends: 1, completedGrades: [20] });
  });

  it('puts a send at 23:30 local on the last day of a month in that month', () => {
    const lateMarch = send('a', { climbedAt: '2026-04-01T03:30:00Z' });
    const inNewYork = build({
      sends: [lateMarch],
      timeZone: 'America/New_York',
      period: { kind: 'month', month: '2026-03' },
    });
    expect(inNewYork.period?.firstSends).toBe(1);
    const inUtc = build({ sends: [lateMarch], timeZone: 'UTC', period: { kind: 'month', month: '2026-03' } });
    expect(inUtc.period?.firstSends).toBe(0);
  });

  it('keeps a day-precision send on its reported day in every zone', () => {
    const imported = send('a', { climbedAt: '2026-03-31 12:00:00', dayPrecision: true, reportingDate: null });
    for (const timeZone of ['Pacific/Auckland', 'Pacific/Honolulu']) {
      const result = build({ sends: [imported], timeZone, period: { kind: 'month', month: '2026-03' } });
      expect(result.period?.examples[0]?.date).toBe('2026-03-31');
    }
  });

  it('lists setups by benchmark sends and defaults to the one with the most', () => {
    const result = build({ sends: [send('steep', { angle: 45 }), send('a'), send('b')] });
    expect(result.setups.map((setup) => [setup.angle, setup.done])).toEqual([
      [40, 2],
      [45, 1],
    ]);
    expect(result.setup?.angle).toBe(40);
  });

  it('breaks a tie between setups by the most recent send', () => {
    const result = build({
      sends: [
        send('steep', { angle: 45, climbedAt: '2026-06-01T10:00:00Z' }),
        send('a', { climbedAt: '2026-01-01T10:00:00Z' }),
      ],
    });
    expect(result.setup?.angle).toBe(45);
  });

  it('answers a setup asked for by name, with no sends on it, against its whole list', () => {
    const result = build({ sends: [send('a')], setup: { boardType: 'kilter', layoutId: 1, angle: 45 } });
    expect(result.setup).toMatchObject({ angle: 45, done: 0, total: 1 });
    expect(result.setups.map((setup) => setup.angle)).toEqual([40]);
    expect(result.closest).toBeNull();
  });

  it('has no setup for a board without a list', () => {
    const result = build({ sends: [send('a')], setup: { boardType: 'woods', layoutId: 1, angle: 40 } });
    expect(result.setup).toBeNull();
  });

  it('lists only the scope board setups, and none outside it', () => {
    const lists = new Map([
      ['kilter', KILTER_LIST],
      ['tension', [entry('t1', { layoutId: 9 })]],
    ]);
    const sends = [
      send('a'),
      send('t1', { boardType: 'tension' }),
      send('t1', { boardType: 'tension', uuid: 'later' }),
    ];
    expect(build({ lists, sends, scope: { boardType: 'tension', layoutId: null } }).setup).toMatchObject({
      boardType: 'tension',
      benchmarkTerm: 'benchmark',
      done: 1,
      total: 1,
    });
    expect(build({ lists, sends, scope: { boardType: 'kilter', layoutId: 8 } }).setups).toEqual([]);
  });

  it('picks the period examples hardest first, three at most, and counts them all', () => {
    const sends = ['a', 'b', 'f', 'g'].map((uuid, index) =>
      send(uuid, { climbedAt: `2026-02-0${index + 1}T10:00:00Z` }),
    );
    const result = build({ sends, period: { kind: 'year', year: 2026 } });
    expect(result.period?.firstSends).toBe(4);
    expect(result.period?.examples.map((example) => example.climbUuid)).toEqual(['g', 'f', 'b']);
    expect(result.period).toMatchObject({ year: 2026, month: null, completedGrades: [] });
  });

  it('has no period summary without a period', () => {
    expect(build({ sends: [send('a')] }).period).toBeNull();
  });
});
