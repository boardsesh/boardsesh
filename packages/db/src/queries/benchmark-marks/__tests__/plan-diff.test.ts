import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  benchmarkBreakerThreshold,
  benchmarkMarkKey,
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

/** The ledger a plan's inserts would leave, numbered from `firstId`. */
function ledgerFrom(inserts: readonly PlannedBenchmarkMarkInsert[], firstId = 1): LedgerBenchmarkMark[] {
  return inserts.map((insert, index) => ({ ...insert, id: firstId + index, clearedAt: null }));
}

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
      { id: 7, climbUuid: 'climb-0', angle: 40, firstMarkedAt: EARLIER, clearedAt: EARLIER, isBaseline: false },
    ];
    const plan = planBenchmarkMarkDiff({ current: marks(1), ledger, now: NOW });
    assert.deepEqual(plan.relistIds, [7]);
    assert.deepEqual(plan.inserts, []);
    assert.deepEqual(plan.clearIds, []);
  });

  it('leaves a cleared mark that is still gone alone', () => {
    const ledger: LedgerBenchmarkMark[] = [
      { id: 7, climbUuid: 'gone', angle: 40, firstMarkedAt: EARLIER, clearedAt: EARLIER, isBaseline: false },
    ];
    const plan = planBenchmarkMarkDiff({ current: [], ledger, now: NOW });
    assert.deepEqual(plan, { firstRun: false, inserts: [], clearIds: [], relistIds: [], breakerTrips: [] });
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
    assert.deepEqual(flood.breakerTrips, [{ layoutId: 1, day: '2026-12-02', count: 400, threshold: 320 }]);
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

  it('counts the breaker per layout, so two layouts each under the limit pass', () => {
    const first = planBenchmarkMarkDiff({ current: marks(10, 1, 'a'), ledger: [], now: EARLIER });
    const plan = planBenchmarkMarkDiff({
      current: [...marks(10, 1, 'a'), ...marks(150, 1, 'b'), ...marks(150, 2, 'c')],
      ledger: ledgerFrom(first.inserts),
      now: NOW,
    });
    assert.deepEqual(plan.breakerTrips, []);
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

  it('is idempotent: re-running on the ledger it produced plans nothing', () => {
    const current = marks(50);
    const first = planBenchmarkMarkDiff({ current, ledger: [], now: EARLIER });
    const again = planBenchmarkMarkDiff({ current, ledger: ledgerFrom(first.inserts), now: NOW });
    assert.deepEqual(again, { firstRun: false, inserts: [], clearIds: [], relistIds: [], breakerTrips: [] });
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
