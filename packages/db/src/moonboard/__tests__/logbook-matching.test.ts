import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ExistingTick, matchExistingTicks, type WaitingEntry } from '../logbook-matching.js';
import type { ResolvedLogRow } from '../logbook-catalogue.js';
import type { MoonLogRow } from '../types.js';

const day = '2026-03-01';

const row = (entryId: number, problemId: number, overrides: Partial<MoonLogRow> = {}): MoonLogRow => ({
  entryId: String(entryId),
  problemId,
  setup: 1,
  angle: 40,
  climbedAt: `${day}T10:00:00`,
  status: 'attempt',
  attemptCount: 1,
  difficulty: null,
  quality: null,
  comment: '',
  isBenchmark: false,
  ...overrides,
});

const tick = (uuid: string, climbUuid: string, attempts: number): ExistingTick => ({
  uuid,
  climb_uuid: climbUuid,
  angle: 40,
  climbed_date: day,
  status: 'attempt',
  attempt_count: attempts,
});

void test('a waiting entry with no catalogue climb holds a tick on at most one climb that day', () => {
  // Native attempt ×2 on climbs A and B; pending Project ×3 on each, and a
  // Project ×1 whose problem has no catalogue climb yet.
  const ticks = [tick('tick-a', 'climb-a', 2), tick('tick-b', 'climb-b', 2)];
  const pendingA: ResolvedLogRow = { row: row(2, 10, { attemptCount: 3 }), canonical: 'climb-a' };
  const pendingB: ResolvedLogRow = { row: row(3, 11, { attemptCount: 3 }), canonical: 'climb-b' };
  const waiting: WaitingEntry[] = [{ row: row(1, 999) }];
  for (const resolved of [
    [pendingA, pendingB],
    [pendingB, pendingA],
  ]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, waiting);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // The gap entry lands on one climb, so it holds climb A's tick (first in
    // group order) and climb B's ×3 links to its native ×2.
    assert.deepEqual(byEntry.get('2'), { action: 'insert', reason: 'repeat' });
    assert.deepEqual(byEntry.get('3'), { action: 'link', tick: ticks[1] });
  }
  // Without the waiting entry both link.
  const alone = matchExistingTicks([pendingA, pendingB], ticks, new Map());
  assert.deepEqual(
    alone.map(({ action }) => action),
    ['link', 'link'],
  );
});

void test('a receipted waiting entry with no catalogue climb holds no tick', () => {
  const ticks = [tick('tick-a', 'climb-a', 2)];
  const pending: ResolvedLogRow = { row: row(2, 10, { attemptCount: 3 }), canonical: 'climb-a' };
  const matches = matchExistingTicks([pending], ticks, new Map(), [pending], [{ row: row(1, 999), receipted: true }]);
  assert.deepEqual(matches, [{ action: 'link', tick: ticks[0] }]);
});

void test('a pending entry claims the exact tick held by a lone waiting entry with no catalogue climb', () => {
  // Native flash on climb A; a pending flash on A (entry 2) and, the same day,
  // a flash on problem 999 (entry 1) with no catalogue climb yet.
  const flash: ExistingTick = { ...tick('tick-a', 'climb-a', 1), status: 'flash' };
  const pending: ResolvedLogRow = { row: row(2, 10, { status: 'flash' }), canonical: 'climb-a' };
  const waiting: WaitingEntry[] = [{ row: row(1, 999, { status: 'flash' }) }];
  // Entry 1 holds the flash in source order, then hands it to entry 2, which
  // would otherwise insert the same status and count. The tick keeps its fields.
  assert.deepEqual(matchExistingTicks([pending], [flash], new Map(), [pending], waiting), [
    { action: 'claim', tick: flash },
  ]);
  // The retry: the claimed tick now has a receipt, so it is gone from the pool.
  // 999 is climb A: it inserts a second flash, as entry 1 or 2 would in one run.
  const aliased: ResolvedLogRow = { row: waiting[0].row, canonical: 'climb-a' };
  assert.deepEqual(matchExistingTicks([aliased], [], new Map(), [pending, aliased]), [
    { action: 'insert', reason: 'none' },
  ]);
  // 999 becomes climb B: it inserts its own flash and climb A keeps one.
  const elsewhere: ResolvedLogRow = { row: waiting[0].row, canonical: 'climb-b' };
  assert.deepEqual(matchExistingTicks([elsewhere], [], new Map(), [pending, elsewhere]), [
    { action: 'insert', reason: 'none' },
  ]);
  assert.deepEqual(matchExistingTicks([pending], [flash], new Map()), [{ action: 'claim', tick: flash }]);
});

void test('the exact-tick hand-off needs a lone placeholder', () => {
  // Two waiting flashes: the lower ids hold in source order and nothing is handed on.
  const flash: ExistingTick = { ...tick('tick-a', 'climb-a', 1), status: 'flash' };
  const pending: ResolvedLogRow = { row: row(3, 10, { status: 'flash' }), canonical: 'climb-a' };
  const waiting: WaitingEntry[] = [
    { row: row(1, 999, { status: 'flash' }) },
    { row: row(2, 998, { status: 'flash' }) },
  ];
  assert.deepEqual(matchExistingTicks([pending], [flash], new Map(), [pending], waiting), [
    { action: 'insert', reason: 'repeat' },
  ]);
});
