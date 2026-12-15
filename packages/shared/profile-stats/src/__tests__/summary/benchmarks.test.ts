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
    const result = build({ sends: [send('a')] });
    expect(result.period).toBeNull();
    expect(result.setup).toMatchObject({ firstSendsInPeriod: 0, completedGradesInPeriod: [] });
  });
});

// The recap's period covers every setup in scope, not only the answered one: a
// Kilter-heavy climber who first sent two Tension benchmarks in November.
describe('buildProfileBenchmarks period across setups', () => {
  const TENSION_LIST: BenchmarkListEntry[] = [
    entry('t-easy', { layoutId: 9, difficulty: 16 }),
    entry('t-hard', { layoutId: 9, difficulty: 22 }),
    entry('t-hard-2', { layoutId: 9, difficulty: 22 }),
  ];
  const lists = new Map([
    ['kilter', KILTER_LIST],
    ['tension', TENSION_LIST],
  ]);
  const kilterHistory = ['a', 'b', 'c', 'f'].map((uuid) => send(uuid, { climbedAt: '2026-02-01T10:00:00Z' }));
  const tensionNovember = [
    send('t-easy', { boardType: 'tension', climbedAt: '2026-11-03T10:00:00Z' }),
    send('t-hard', { boardType: 'tension', climbedAt: '2026-11-20T10:00:00Z', status: 'flash' }),
  ];
  const sends = [...kilterHistory, ...tensionNovember];
  const november = { kind: 'month', month: '2026-11' } as const;

  function sumOfSetups(result: ReturnType<typeof build>): number {
    return result.setups.reduce((sum, setup) => sum + setup.firstSendsInPeriod, 0);
  }

  it('counts another board first sends in the month when every board is in scope', () => {
    const result = build({ lists, sends, period: november });
    expect(result.setup).toMatchObject({ boardType: 'kilter', done: 4, firstSendsInPeriod: 0 });
    expect(result.setups.find((setup) => setup.boardType === 'tension')?.firstSendsInPeriod).toBe(2);
    expect(result.period?.firstSends).toBe(2);
    expect(result.period?.examples.map((example) => [example.boardType, example.layoutId, example.climbUuid])).toEqual([
      ['tension', 9, 't-hard'],
      ['tension', 9, 't-easy'],
    ]);
    expect(sumOfSetups(result)).toBe(result.period?.firstSends);
  });

  it('sums every setup over a year, and picks the examples hardest first across boards', () => {
    // g is a grade-20 Kilter benchmark, first sent in June.
    const kilterJune = send('g', { climbedAt: '2026-06-01T10:00:00Z' });
    const result = build({ lists, sends: [...sends, kilterJune], period: { kind: 'year', year: 2026 } });
    expect(result.period?.firstSends).toBe(7);
    expect(sumOfSetups(result)).toBe(7);
    expect(result.period?.examples.map((example) => example.climbUuid)).toEqual(['t-hard', 'g', 'f']);
  });

  it('counts only the scope board when one is named', () => {
    const tension = build({ lists, sends, period: november, scope: { boardType: 'tension', layoutId: null } });
    expect(tension.period?.firstSends).toBe(2);
    expect(tension.period?.examples).toHaveLength(2);
    const kilter = build({ lists, sends, period: november, scope: { boardType: 'kilter', layoutId: null } });
    expect(kilter.period).toMatchObject({ firstSends: 0, examples: [], completedGrades: [] });
    expect(sumOfSetups(kilter)).toBe(0);
    const otherLayout = build({ lists, sends, period: november, scope: { boardType: 'tension', layoutId: 8 } });
    expect(otherLayout.period?.firstSends).toBe(0);
  });

  it('keeps the whole scope in the period when a setup is named', () => {
    const result = build({ lists, sends, period: november, setup: { boardType: 'kilter', layoutId: 1, angle: 45 } });
    expect(result.setup).toMatchObject({ boardType: 'kilter', angle: 45, firstSendsInPeriod: 0 });
    expect(result.period?.firstSends).toBe(2);
  });

  it('reports a grade completed on another board on that setup, never merged into the answered one', () => {
    const finished = [...sends, send('t-hard-2', { boardType: 'tension', climbedAt: '2026-11-25T10:00:00Z' })];
    const result = build({ lists, sends: finished, period: november });
    const tension = result.setups.find((setup) => setup.boardType === 'tension');
    expect(tension?.completedGradesInPeriod).toEqual([16, 22]);
    expect(result.setup?.boardType).toBe('kilter');
    expect(result.period?.completedGrades).toEqual([]);
    const tensionSetup = { boardType: 'tension', layoutId: 9, angle: 40 };
    const answered = build({ lists, sends: finished, period: november, setup: tensionSetup });
    expect(answered.period?.completedGrades).toEqual([16, 22]);
    expect(answered.setup?.completedGradesInPeriod).toEqual([16, 22]);
  });

  it('counts a climb benchmarked at two angles once per angle, on each setup', () => {
    const twoAngles = new Map([['kilter', [entry('both'), entry('both', { angle: 45, difficulty: 20 })]]]);
    const result = build({
      lists: twoAngles,
      sends: [send('both', { climbedAt: '2026-11-02T10:00:00Z' }), send('both', { angle: 45 })],
      period: november,
    });
    expect(result.setups.map((setup) => [setup.angle, setup.firstSendsInPeriod])).toEqual([
      [40, 1],
      [45, 0],
    ]);
    const bothInNovember = build({
      lists: twoAngles,
      sends: [
        send('both', { climbedAt: '2026-11-02T10:00:00Z' }),
        send('both', { angle: 45, climbedAt: '2026-11-04T10:00:00Z' }),
      ],
      period: november,
    });
    expect(bothInNovember.period?.firstSends).toBe(2);
    expect(bothInNovember.period?.examples.map((example) => example.angle)).toEqual([45, 40]);
    expect(sumOfSetups(bothInNovember)).toBe(2);
  });

  it('answers a period with nothing in scope as zero, not null', () => {
    expect(build({ lists, sends: [], period: november }).period).toEqual({
      month: '2026-11',
      year: null,
      firstSends: 0,
      examples: [],
      completedGrades: [],
    });
  });
});
