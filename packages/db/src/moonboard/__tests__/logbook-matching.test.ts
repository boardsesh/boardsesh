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

void test('a pending entry claims an exact tick before a waiting entry with no catalogue climb', () => {
  // Native flash on climb A; a pending flash on A (entry 2) and, the same day,
  // a flash on problem 999 (entry 1) with no catalogue climb yet.
  const flash: ExistingTick = { ...tick('tick-a', 'climb-a', 1), status: 'flash' };
  const pending: ResolvedLogRow = { row: row(2, 10, { status: 'flash' }), canonical: 'climb-a' };
  const waiting: WaitingEntry[] = [{ row: row(1, 999, { status: 'flash' }) }];
  // 999 may become a new climb, so entry 2 claims the flash: one ascent, one tick.
  assert.deepEqual(matchExistingTicks([pending], [flash], new Map(), [pending], waiting), [
    { action: 'claim', tick: flash },
  ]);
});

void test('a waiting entry with a known climb takes an exact tick in source order', () => {
  // Native ×5 and ×3 on climb A; Projects (1) ×5, (2) ×1 and (3) ×5 that day.
  const ticks = [tick('tick-5', 'climb-a', 5), tick('tick-3', 'climb-a', 3)];
  const second: ResolvedLogRow = { row: row(2, 10, { attemptCount: 1 }), canonical: 'climb-a' };
  const third: ResolvedLogRow = { row: row(3, 10, { attemptCount: 5 }), canonical: 'climb-a' };
  const first = row(1, 999, { attemptCount: 5 });
  // Entry 1's climb is known: it holds the ×5, so entry 2 links to the ×3 and
  // entry 3 gets its own ×5. Its retry claims the ×5: 3 + 5 + 5 attempts.
  const known: WaitingEntry[] = [{ row: first, canonical: 'climb-a' }];
  assert.deepEqual(matchExistingTicks([second, third], ticks, new Map(), [second, third], known), [
    { action: 'link', tick: ticks[1] },
    { action: 'insert', reason: 'repeat' },
  ]);
  const retry: ResolvedLogRow = { row: first, canonical: 'climb-a' };
  assert.deepEqual(matchExistingTicks([retry], [ticks[0]], new Map(), [retry, second, third]), [
    { action: 'claim', tick: ticks[0] },
  ]);
  // With no catalogue climb, entry 3 claims the ×5 first and entry 1 holds the
  // ×3, so entry 2 gets its own ×1. If 999 is climb A, its retry links to the
  // ×3 and keeps the climber's count: 1 + 3 + 5 attempts.
  const uncatalogued: WaitingEntry[] = [{ row: first }];
  assert.deepEqual(matchExistingTicks([second, third], ticks, new Map(), [second, third], uncatalogued), [
    { action: 'insert', reason: 'repeat' },
    { action: 'claim', tick: ticks[0] },
  ]);
  assert.deepEqual(matchExistingTicks([retry], [ticks[1]], new Map(), [retry, second, third]), [
    { action: 'link', tick: ticks[1] },
  ]);
});
