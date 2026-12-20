import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  benchmarkBreakerThreshold,
  benchmarkMarkKey,
  isBenchmarkChurn,
  planBenchmarkMarkDiff,
  type BenchmarkMarkSeed,
  type CurrentBenchmarkMark,
  type LedgerBenchmarkMark,
  type PlannedBenchmarkMarkInsert,
} from '../plan-diff';

const NOW = new Date('2026-12-02T06:00:00.000Z');
const EARLIER = new Date('2026-11-01T06:00:00.000Z');

function marks(count: number, layoutId: number | null = 1, prefix = 'climb'): CurrentBenchmarkMark[] {
  return Array.from({ length: count }, (_, index) => ({ climbUuid: `${prefix}-${index}`, angle: 40, layoutId }));
}

/** The ledger a plan's inserts would leave, numbered from `firstId`, on `layoutId`. */
function ledgerFrom(
  inserts: readonly PlannedBenchmarkMarkInsert[],
  firstId = 1,
  layoutId: number | null = 1,
): LedgerBenchmarkMark[] {
  return inserts.map((insert, index) => ({ ...insert, id: firstId + index, layoutId, clearedAt: null }));
}

const EMPTY_PLAN = { firstRun: false, inserts: [], clearIds: [], relistIds: [], moves: [], breakerTrips: [] };

describe('planBenchmarkMarkDiff', () => {
  it('stores a first run as baseline when there are no history seeds (Kilter)', () => {
    const plan = planBenchmarkMarkDiff({ current: marks(5000), ledger: [], now: NOW });
    assert.equal(plan.firstRun, true);
    assert.equal(plan.inserts.length, 5000);
    assert.ok(plan.inserts.every((insert) => insert.isBaseline && insert.firstMarkedAt === NOW));
    assert.deepEqual(plan.breakerTrips, []);
  });

  it('dates a seeded first run from history: first snapshot is baseline, later is dated, unseen is now', () => {
    const current: CurrentBenchmarkMark[] = [
      { climbUuid: 'in-first-snapshot', angle: 40, layoutId: 11 },
      { climbUuid: 'marked-later', angle: 40, layoutId: 11 },
      { climbUuid: 'this-week', angle: 40, layoutId: 11 },
    ];
    const firstSnapshot = new Date('2025-06-01T06:00:00.000Z');
    const seeds = new Map<string, BenchmarkMarkSeed>([
      [benchmarkMarkKey(current[0]), { kind: 'first-snapshot', at: firstSnapshot }],
      [benchmarkMarkKey(current[1]), { kind: 'dated', at: EARLIER }],
    ]);
    const plan = planBenchmarkMarkDiff({ current, ledger: [], now: NOW, seeds });
    assert.deepEqual(
      plan.inserts.map(({ climbUuid, firstMarkedAt, isBaseline }) => [climbUuid, firstMarkedAt, isBaseline]),
      [
        ['in-first-snapshot', firstSnapshot, true],
        ['marked-later', EARLIER, false],
        ['this-week', NOW, false],
      ],
    );
  });

  it('ignores seeds once the board has ledger rows', () => {
    const first = planBenchmarkMarkDiff({ current: marks(3), ledger: [], now: EARLIER });
    const fresh = { climbUuid: 'fresh', angle: 40, layoutId: 1 };
    const seeds = new Map<string, BenchmarkMarkSeed>([
      [benchmarkMarkKey(fresh), { kind: 'first-snapshot', at: EARLIER }],
    ]);
    const plan = planBenchmarkMarkDiff({
      current: [...marks(3), fresh],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
      seeds,
    });
    assert.deepEqual(plan.inserts, [{ climbUuid: 'fresh', angle: 40, firstMarkedAt: NOW, isBaseline: false }]);
  });

  it('dates a new mark on a later run now, and not as baseline', () => {
    const first = planBenchmarkMarkDiff({ current: marks(10), ledger: [], now: EARLIER });
    const plan = planBenchmarkMarkDiff({
      current: [...marks(10), { climbUuid: 'new-one', angle: 45, layoutId: 1 }],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.equal(plan.firstRun, false);
    assert.deepEqual(plan.inserts, [{ climbUuid: 'new-one', angle: 45, firstMarkedAt: NOW, isBaseline: false }]);
    assert.deepEqual(plan.clearIds, []);
    assert.deepEqual(plan.relistIds, []);
  });

  it('treats each angle of a climb as its own mark', () => {
    const first = planBenchmarkMarkDiff({ current: marks(1), ledger: [], now: EARLIER });
    const plan = planBenchmarkMarkDiff({
      current: [...marks(1), { climbUuid: 'climb-0', angle: 25, layoutId: 1 }],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.deepEqual(
      plan.inserts.map((insert) => [insert.climbUuid, insert.angle]),
      [['climb-0', 25]],
    );
  });

  it('clears a mark that left the list', () => {
    const first = planBenchmarkMarkDiff({ current: marks(3), ledger: [], now: EARLIER });
    const ledger = ledgerFrom(first.inserts);
    const plan = planBenchmarkMarkDiff({ current: marks(2), ledger, now: NOW });
    assert.deepEqual(plan.inserts, []);
    assert.deepEqual(plan.clearIds, [3]);
  });

  it('relists a cleared mark without re-dating it', () => {
    const ledger: LedgerBenchmarkMark[] = [
      {
        id: 7,
        climbUuid: 'climb-0',
        angle: 40,
        layoutId: 1,
        firstMarkedAt: EARLIER,
        clearedAt: EARLIER,
        isBaseline: false,
      },
    ];
    const plan = planBenchmarkMarkDiff({ current: marks(1), ledger, now: NOW });
    assert.deepEqual(plan.relistIds, [7]);
    assert.deepEqual(plan.inserts, []);
    assert.deepEqual(plan.clearIds, []);
  });

  it('leaves a cleared mark that is still gone alone', () => {
    const ledger: LedgerBenchmarkMark[] = [
      {
        id: 7,
        climbUuid: 'gone',
        angle: 40,
        layoutId: 1,
        firstMarkedAt: EARLIER,
        clearedAt: EARLIER,
        isBaseline: false,
      },
    ];
    const plan = planBenchmarkMarkDiff({ current: [], ledger, now: NOW });
    assert.deepEqual(plan, EMPTY_PLAN);
  });

  it('trips the breaker above max(200, 5% of the layout) and stores the group as baseline', () => {
    const existing = marks(6000, 1, 'old');
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    // 5% of 6,301 current marks is 316: 301 new marks stay under it.
    const underLimit = planBenchmarkMarkDiff({
      current: [...existing, ...marks(301, 1, 'new')],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.deepEqual(underLimit.breakerTrips, []);
    assert.ok(underLimit.inserts.every((insert) => !insert.isBaseline));

    const flood = planBenchmarkMarkDiff({
      current: [...existing, ...marks(400, 1, 'new')],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.deepEqual(flood.breakerTrips, [
      { reason: 'layout', layoutId: 1, day: '2026-12-02', count: 400, threshold: 320 },
    ]);
    assert.equal(flood.inserts.length, 400);
    assert.ok(flood.inserts.every((insert) => insert.isBaseline && insert.firstMarkedAt === NOW));
  });

  it('does not trip on a MoonBoard-sized import of 157 marks', () => {
    const existing = marks(1200, 15, 'old');
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    const plan = planBenchmarkMarkDiff({
      current: [...existing, ...marks(157, 15, 'import')],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.deepEqual(plan.breakerTrips, []);
    assert.equal(plan.inserts.filter((insert) => !insert.isBaseline).length, 157);
  });

  it('counts the layout breaker per layout, so two layouts each under the limit pass on a big board', () => {
    // 5% of the board's 6,310 marks is 316, so the 300 together pass the board cap too.
    const existing = marks(6000, 3, 'old');
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    const plan = planBenchmarkMarkDiff({
      current: [...existing, ...marks(150, 1, 'b'), ...marks(150, 2, 'c')],
      ledger: ledgerFrom(first.inserts, 1, 3),
      now: NOW,
    });
    assert.deepEqual(plan.breakerTrips, []);
    assert.equal(plan.inserts.filter((insert) => !insert.isBaseline).length, 300);
  });

  it('counts seeded marks per day, so months of history do not add up to a trip', () => {
    const current = [...marks(150, 1, 'september'), ...marks(150, 1, 'november')];
    const seeds = new Map<string, BenchmarkMarkSeed>();
    for (const mark of current) {
      const at = mark.climbUuid.startsWith('september') ? new Date('2026-09-15T06:00:00Z') : EARLIER;
      seeds.set(benchmarkMarkKey(mark), { kind: 'dated', at });
    }
    const plan = planBenchmarkMarkDiff({ current, ledger: [], now: NOW, seeds });
    assert.deepEqual(plan.breakerTrips, []);
    assert.equal(plan.inserts.filter((insert) => !insert.isBaseline).length, 300);
  });

  it('caps the whole board per day, so a flood spread across layouts is baseline', () => {
    // 3,000 marks over three layouts: the board cap is max(200, 5% of 3,270) = 200.
    const existing = [...marks(1000, 1, 'a'), ...marks(1000, 2, 'b'), ...marks(1000, 3, 'c')];
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    const flood = [...marks(90, 1, 'new-a'), ...marks(90, 2, 'new-b'), ...marks(90, 3, 'new-c')];
    const plan = planBenchmarkMarkDiff({
      current: [...existing, ...flood],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.deepEqual(plan.breakerTrips, [{ reason: 'board', day: '2026-12-02', count: 270, threshold: 200 }]);
    assert.equal(plan.inserts.length, 270);
    assert.ok(plan.inserts.every((insert) => insert.isBaseline && insert.firstMarkedAt === NOW));
  });

  it('caps the board per UTC day, so seeded days under the cap each pass', () => {
    const current = [...marks(120, 1, 'sep-a'), ...marks(120, 2, 'nov-b')];
    const seeds = new Map<string, BenchmarkMarkSeed>();
    for (const mark of current) {
      const at = mark.climbUuid.startsWith('sep') ? new Date('2026-09-15T06:00:00Z') : EARLIER;
      seeds.set(benchmarkMarkKey(mark), { kind: 'dated', at });
    }
    const plan = planBenchmarkMarkDiff({ current, ledger: [], now: NOW, seeds });
    assert.deepEqual(plan.breakerTrips, []);
  });

  it('moves an alias source mark to its canonical climb with its date and baseline flag', () => {
    const ledger: LedgerBenchmarkMark[] = [
      { id: 1, climbUuid: 'kept', angle: 40, layoutId: 1, firstMarkedAt: EARLIER, clearedAt: null, isBaseline: true },
      { id: 2, climbUuid: 'OLD-A', angle: 40, layoutId: 1, firstMarkedAt: EARLIER, clearedAt: null, isBaseline: true },
      { id: 3, climbUuid: 'old-b', angle: 40, layoutId: 1, firstMarkedAt: EARLIER, clearedAt: null, isBaseline: false },
      // Cleared on an earlier night: still the mark that moved.
      {
        id: 4,
        climbUuid: 'old-c',
        angle: 40,
        layoutId: 1,
        firstMarkedAt: EARLIER,
        clearedAt: EARLIER,
        isBaseline: true,
      },
    ];
    const current: CurrentBenchmarkMark[] = [
      { climbUuid: 'kept', angle: 40, layoutId: 1 },
      { climbUuid: 'canon-a', angle: 40, layoutId: 1 },
      { climbUuid: 'canon-b', angle: 40, layoutId: 1 },
      { climbUuid: 'canon-c', angle: 40, layoutId: 1 },
      // Same alias, other angle: the source had no mark there, so it is new.
      { climbUuid: 'canon-a', angle: 45, layoutId: 1 },
    ];
    const plan = planBenchmarkMarkDiff({
      current,
      ledger,
      now: NOW,
      aliases: [
        { aliasUuid: 'old-a', canonicalUuid: 'canon-a' },
        { aliasUuid: 'old-b', canonicalUuid: 'canon-b' },
        { aliasUuid: 'old-c', canonicalUuid: 'canon-c' },
      ],
    });
    assert.deepEqual(plan.inserts, [
      { climbUuid: 'canon-a', angle: 40, firstMarkedAt: EARLIER, isBaseline: true },
      { climbUuid: 'canon-b', angle: 40, firstMarkedAt: EARLIER, isBaseline: false },
      { climbUuid: 'canon-c', angle: 40, firstMarkedAt: EARLIER, isBaseline: true },
      { climbUuid: 'canon-a', angle: 45, firstMarkedAt: NOW, isBaseline: false },
    ]);
    assert.equal(plan.moves.length, 3);
    assert.deepEqual(plan.clearIds, [2, 3]);
  });

  it('keeps alias moves out of the churn guard and the breakers', () => {
    const sources = marks(300, 1, 'alias');
    const first = planBenchmarkMarkDiff({ current: sources, ledger: [], now: EARLIER });
    const canonical = marks(300, 1, 'canon');
    const plan = planBenchmarkMarkDiff({
      current: canonical,
      ledger: ledgerFrom(first.inserts),
      now: NOW,
      aliases: sources.map((source, index) => ({
        aliasUuid: source.climbUuid,
        canonicalUuid: canonical[index].climbUuid,
      })),
    });
    assert.equal(plan.moves.length, 300);
    assert.equal(plan.clearIds.length, 300);
    assert.deepEqual(plan.breakerTrips, []);
    assert.ok(plan.inserts.every((insert) => insert.isBaseline && insert.firstMarkedAt === EARLIER));
  });

  it('stores alias-linked adds that roughly equal alias-linked clears as churn', () => {
    const existing = marks(100, 1, 'old');
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    const ledger = ledgerFrom(first.inserts);
    // A dedup pass merged old-N into canon-N, and the marks came back at 45°,
    // not 40°, so none is a same-angle move.
    const merged = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ aliasUuid: `old-${index}`, canonicalUuid: `canon-${index}` }));
    const readded = (count: number) => marks(count, 1, 'canon').map((mark) => ({ ...mark, angle: 45 }));

    // 40 cleared, 38 added, all linked: within 10% and both above 20.
    const churn = planBenchmarkMarkDiff({
      current: [...existing.slice(40), ...readded(38)],
      ledger,
      now: NOW,
      aliases: merged(40),
    });
    assert.deepEqual(churn.moves, []);
    assert.deepEqual(churn.breakerTrips, [{ reason: 'churn', layoutId: 1, day: '2026-12-02', count: 38, clears: 38 }]);
    assert.ok(churn.inserts.every((insert) => insert.isBaseline));

    // 40 linked clears (ten extra duplicates merged into canon-0), 30 linked
    // adds: more than 10% apart, so a real change.
    const apart = planBenchmarkMarkDiff({
      current: [...existing.slice(40), ...readded(30)],
      ledger,
      now: NOW,
      aliases: [
        ...merged(30),
        ...Array.from({ length: 10 }, (_, index) => ({ aliasUuid: `old-${30 + index}`, canonicalUuid: `canon-0` })),
      ],
    });
    assert.deepEqual(apart.breakerTrips, []);
    assert.ok(apart.inserts.every((insert) => !insert.isBaseline));

    // 20 linked each way: too few to call churn.
    const small = planBenchmarkMarkDiff({
      current: [...existing.slice(20), ...readded(20)],
      ledger,
      now: NOW,
      aliases: merged(20),
    });
    assert.deepEqual(small.breakerTrips, []);
  });

  it('never calls adds churn when they are not alias-linked to the clears', () => {
    const existing = marks(100, 1, 'old');
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    // 40 cleared, 40 added on the same layout, but no alias ties them.
    const plan = planBenchmarkMarkDiff({
      current: [...existing.slice(40), ...marks(40, 1, 'new')],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.deepEqual(plan.breakerTrips, []);
    assert.equal(plan.clearIds.length, 40);
    assert.equal(plan.inserts.filter((insert) => !insert.isBaseline).length, 40);
  });

  it('counts churn per layout, so linked clears on one layout never hide adds on another', () => {
    const existing = marks(100, 2, 'old');
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    const plan = planBenchmarkMarkDiff({
      current: [...existing.slice(40), ...marks(40, 1, 'canon').map((mark) => ({ ...mark, angle: 45 }))],
      ledger: ledgerFrom(first.inserts, 1, 2),
      now: NOW,
      aliases: Array.from({ length: 40 }, (_, index) => ({
        aliasUuid: `old-${index}`,
        canonicalUuid: `canon-${index}`,
      })),
    });
    assert.deepEqual(plan.breakerTrips, []);
    assert.equal(plan.inserts.filter((insert) => !insert.isBaseline).length, 40);
  });

  // The importer had not run in a while; on 2026-12-02 it picked up 157 real
  // MoonBoard benchmarks at once (at most 58 per layout, all 57 of 2016 @25°) on
  // a board of about 3,070 marks. The owner confirmed them as real: they must
  // stay new under every guard, even beside clears of the same size.
  it('keeps the 2026-12-02 MoonBoard batch new, with or without same-sized clears', () => {
    const existing = [...marks(1100, 1, 'y2016'), ...marks(1000, 2, 'y2019'), ...marks(813, 3, 'y2024')];
    const first = planBenchmarkMarkDiff({ current: existing, ledger: [], now: EARLIER });
    const ledger = [
      ...ledgerFrom(first.inserts.slice(0, 1100), 1, 1),
      ...ledgerFrom(first.inserts.slice(1100, 2100), 1101, 2),
      ...ledgerFrom(first.inserts.slice(2100), 2101, 3),
    ];
    const batch = [
      ...marks(57, 1, 'new-2016').map((mark) => ({ ...mark, angle: 25 })),
      ...marks(58, 2, 'new-2019'),
      ...marks(42, 3, 'new-2024'),
    ];
    const plain = planBenchmarkMarkDiff({ current: [...existing, ...batch], ledger, now: NOW });
    assert.equal(plain.firstRun, false);
    assert.deepEqual(plain.breakerTrips, []);
    assert.equal(plain.inserts.length, 157);
    assert.ok(plain.inserts.every((insert) => !insert.isBaseline && insert.firstMarkedAt === NOW));

    // The same batch while the importer also drops 57 / 58 / 42 old marks on those layouts.
    const withClears = planBenchmarkMarkDiff({
      current: [...existing.slice(57, 1100), ...existing.slice(1158, 2100), ...existing.slice(2142), ...batch],
      ledger,
      now: NOW,
    });
    assert.equal(withClears.clearIds.length, 157);
    assert.deepEqual(withClears.breakerTrips, []);
    assert.equal(withClears.inserts.filter((insert) => !insert.isBaseline).length, 157);
  });

  it('is idempotent: re-running on the ledger it produced plans nothing', () => {
    const current = marks(50);
    const first = planBenchmarkMarkDiff({ current, ledger: [], now: EARLIER });
    const again = planBenchmarkMarkDiff({ current, ledger: ledgerFrom(first.inserts), now: NOW });
    assert.deepEqual(again, EMPTY_PLAN);
  });

  it('collapses a duplicated current mark into one insert', () => {
    const plan = planBenchmarkMarkDiff({ current: [...marks(1), ...marks(1)], ledger: [], now: NOW });
    assert.equal(plan.inserts.length, 1);
  });
});

describe('benchmarkBreakerThreshold', () => {
  it('is 200 for small layouts and 5% for large ones', () => {
    assert.equal(benchmarkBreakerThreshold(0), 200);
    assert.equal(benchmarkBreakerThreshold(3000), 200);
    assert.equal(benchmarkBreakerThreshold(4001), 201);
    assert.equal(benchmarkBreakerThreshold(10_000), 500);
  });
});

describe('isBenchmarkChurn', () => {
  it('needs both sides above 20 and within 10% of each other', () => {
    assert.equal(isBenchmarkChurn(21, 21), true);
    assert.equal(isBenchmarkChurn(100, 91), true);
    assert.equal(isBenchmarkChurn(100, 89), false);
    assert.equal(isBenchmarkChurn(20, 20), false);
    assert.equal(isBenchmarkChurn(500, 0), false);
  });
});
