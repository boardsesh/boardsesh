import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { benchmarkSeedsFromHistory, type BenchmarkHistorySummary } from '../history-seeds';
import { benchmarkMarkKey, planBenchmarkMarkDiff } from '../plan-diff';

const FIRST_SNAPSHOT = new Date('2025-06-01T06:00:00.000Z');
const SLOW_FIRST_SNAPSHOT_ROW = new Date('2025-06-01T18:00:00.000Z');
const LATER_SNAPSHOT = new Date('2026-09-14T06:00:00.000Z');
const NOW = new Date('2026-12-02T06:00:00.000Z');

function summary(climbUuid: string, firstSeenAt: Date, firstRealAt: Date | null): BenchmarkHistorySummary {
  return { climbUuid, angle: 40, firstSeenAt, firstRealAt };
}

describe('benchmarkSeedsFromHistory', () => {
  it('returns undefined with no history, so the first run is a plain baseline', () => {
    assert.equal(benchmarkSeedsFromHistory([]), undefined);
  });

  it('seeds first-snapshot marks as baseline, later ones dated, and never-real ones not at all', () => {
    const seeds = benchmarkSeedsFromHistory([
      summary('in-first', FIRST_SNAPSHOT, FIRST_SNAPSHOT),
      summary('slow-first', FIRST_SNAPSHOT, SLOW_FIRST_SNAPSHOT_ROW),
      summary('later', FIRST_SNAPSHOT, LATER_SNAPSHOT),
      // In every snapshot, but only ever as NaN or zero: the query's
      // realBenchmarkCondition filter leaves firstRealAt null.
      summary('never-real', FIRST_SNAPSHOT, null),
    ]);
    assert.ok(seeds);
    assert.deepEqual(seeds.get(benchmarkMarkKey({ climbUuid: 'in-first', angle: 40 })), {
      kind: 'first-snapshot',
      at: FIRST_SNAPSHOT,
    });
    assert.deepEqual(seeds.get(benchmarkMarkKey({ climbUuid: 'slow-first', angle: 40 })), {
      kind: 'first-snapshot',
      at: SLOW_FIRST_SNAPSHOT_ROW,
    });
    assert.deepEqual(seeds.get(benchmarkMarkKey({ climbUuid: 'later', angle: 40 })), {
      kind: 'dated',
      at: LATER_SNAPSHOT,
    });
    assert.equal(seeds.has(benchmarkMarkKey({ climbUuid: 'never-real', angle: 40 })), false);
  });

  it('takes the board first snapshot from the earliest row of any climb', () => {
    // A climb added later is first seen later; its first real row is still
    // outside the board's first snapshot.
    const seeds = benchmarkSeedsFromHistory([
      summary('old', FIRST_SNAPSHOT, FIRST_SNAPSHOT),
      summary('added-later', LATER_SNAPSHOT, LATER_SNAPSHOT),
    ]);
    assert.equal(seeds?.get(benchmarkMarkKey({ climbUuid: 'added-later', angle: 40 }))?.kind, 'dated');
  });

  it('feeds the planner: Tension seeding gives baseline, dated and now', () => {
    const current = ['in-first', 'later', 'not-snapshotted-yet'].map((climbUuid) => ({
      climbUuid,
      angle: 40,
      layoutId: 11,
    }));
    const seeds = benchmarkSeedsFromHistory([
      summary('in-first', FIRST_SNAPSHOT, FIRST_SNAPSHOT),
      summary('later', FIRST_SNAPSHOT, LATER_SNAPSHOT),
    ]);
    const plan = planBenchmarkMarkDiff({ current, ledger: [], now: NOW, seeds });
    assert.deepEqual(
      plan.inserts.map(({ climbUuid, firstMarkedAt, isBaseline }) => [climbUuid, firstMarkedAt, isBaseline]),
      [
        ['in-first', FIRST_SNAPSHOT, true],
        ['later', LATER_SNAPSHOT, false],
        ['not-snapshotted-yet', NOW, false],
      ],
    );
  });
});
