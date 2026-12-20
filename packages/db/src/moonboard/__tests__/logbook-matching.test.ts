import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogClimbUuid, legacyCatalogClimbUuid } from '../identity.js';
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
  // With no catalogue climb, entry 3 claims the ×5 first. Entry 1 still holds
  // the ×5 it yielded and takes no other tick, so entry 2 links to the ×3. If
  // 999 is climb A, its retry gets its own ×5: 3 + 5 + 5 attempts, as above. If
  // it becomes a new climb, no native tick is left beside an imported copy.
  const uncatalogued: WaitingEntry[] = [{ row: first }];
  assert.deepEqual(matchExistingTicks([second, third], ticks, new Map(), [second, third], uncatalogued), [
    { action: 'link', tick: ticks[1] },
    { action: 'claim', tick: ticks[0] },
  ]);
  assert.deepEqual(matchExistingTicks([retry], [], new Map(), [retry, second, third]), [
    { action: 'insert', reason: 'none' },
  ]);
});

void test('a waiting entry with no catalogue climb that yields an exact tick holds no tick on a later climb', () => {
  // Native attempt ×1 on climb A and ×2 on climb B; pending Project ×1 on A
  // (entry 2) and ×3 on B (entry 3); a Project ×1 on problem 999 (entry 1)
  // with no catalogue climb yet.
  const ticks = [tick('tick-a', 'climb-a', 1), tick('tick-b', 'climb-b', 2)];
  const pendingA: ResolvedLogRow = { row: row(2, 10), canonical: 'climb-a' };
  const pendingB: ResolvedLogRow = { row: row(3, 11, { attemptCount: 3 }), canonical: 'climb-b' };
  const waiting: WaitingEntry[] = [{ row: row(1, 999) }];
  for (const resolved of [
    [pendingA, pendingB],
    [pendingB, pendingA],
  ]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, waiting);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // Entry 2 claims A's exact tick. Entry 1 would have taken it first, so it
    // holds a tick on climb A and none on climb B, where entry 3 links.
    assert.deepEqual(byEntry.get('2'), { action: 'claim', tick: ticks[0] });
    assert.deepEqual(byEntry.get('3'), { action: 'link', tick: ticks[1] });
  }
  // A waiting entry with a higher id than entry 2 yields nothing: entry 2 would
  // claim the tick in a run with every entry. So entry 4 may still hold B's
  // tick ahead of a Project ×3 there with id 5.
  const laterB: ResolvedLogRow = { row: row(5, 11, { attemptCount: 3 }), canonical: 'climb-b' };
  const later: WaitingEntry[] = [{ row: row(4, 999) }];
  const matches = matchExistingTicks([pendingA, laterB], ticks, new Map(), [pendingA, laterB], later);
  assert.deepEqual(matches, [
    { action: 'claim', tick: ticks[0] },
    { action: 'insert', reason: 'repeat' },
  ]);
});

void test('a waiting entry with no catalogue climb that yields an exact tick takes its claimer’s place', () => {
  // Native ×5 and ×3 on climb A; Projects ×5 on problem 999 (entry 1, no
  // catalogue climb yet), ×5 on A (entry 3) and ×1 on A (entry 4) that day.
  const ticks = [tick('tick-5', 'climb-a', 5), tick('tick-3', 'climb-a', 3)];
  const third: ResolvedLogRow = { row: row(3, 10, { attemptCount: 5 }), canonical: 'climb-a' };
  const fourth: ResolvedLogRow = { row: row(4, 10), canonical: 'climb-a' };
  const first = row(1, 999, { attemptCount: 5 });
  const firstOnA: ResolvedLogRow = { row: first, canonical: 'climb-a' };
  // In one run: entry 1 claims ×5, entry 3 links to ×3, entry 4 is a new ×1.
  assert.deepEqual(matchExistingTicks([firstOnA, third, fourth], ticks, new Map()), [
    { action: 'claim', tick: ticks[0] },
    { action: 'link', tick: ticks[1] },
    { action: 'insert', reason: 'repeat' },
  ]);
  for (const resolved of [
    [third, fourth],
    [fourth, third],
  ]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, [{ row: first }]);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // Entry 3 claims the ×5. Entry 1 runs in entry 3's place and holds the ×3,
    // so entry 4 gets its own ×1 rather than hiding it behind the ×3.
    assert.deepEqual(byEntry.get('3'), { action: 'claim', tick: ticks[0] });
    assert.deepEqual(byEntry.get('4'), { action: 'insert', reason: 'repeat' });
  }
  // If 999 is climb A, the retry links to the ×3: 5 + 1 + 3 attempts, as in one run.
  assert.deepEqual(matchExistingTicks([firstOnA], [ticks[1]], new Map(), [firstOnA, third, fourth]), [
    { action: 'link', tick: ticks[1] },
  ]);
});

void test('a yielding waiting entry takes the slot of the claimer a single run pushes out', () => {
  // Native ×5, ×5 and ×3 on climb A; Projects ×5 on problem 999 (entry 1, no
  // catalogue climb yet), ×5 (entry 2), ×1 (entry 3) and ×5 (entry 4) on A.
  const ticks = [tick('tick-5a', 'climb-a', 5), tick('tick-5b', 'climb-a', 5), tick('tick-3', 'climb-a', 3)];
  const second: ResolvedLogRow = { row: row(2, 10, { attemptCount: 5 }), canonical: 'climb-a' };
  const third: ResolvedLogRow = { row: row(3, 10), canonical: 'climb-a' };
  const fourth: ResolvedLogRow = { row: row(4, 10, { attemptCount: 5 }), canonical: 'climb-a' };
  const first = row(1, 999, { attemptCount: 5 });
  const firstOnA: ResolvedLogRow = { row: first, canonical: 'climb-a' };
  // In one run: 1 and 2 claim the ×5s, 3 links to the ×3, 4 is a new ×5: 18.
  assert.deepEqual(matchExistingTicks([firstOnA, second, third, fourth], ticks, new Map()), [
    { action: 'claim', tick: ticks[0] },
    { action: 'claim', tick: ticks[1] },
    { action: 'link', tick: ticks[2] },
    { action: 'insert', reason: 'repeat' },
  ]);
  for (const resolved of [
    [second, third, fourth],
    [fourth, third, second],
  ]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, [{ row: first }]);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // Entries 2 and 4 claim the ×5s. Entry 1 runs in entry 4's slot, the one a
    // single run pushes out, so entry 3 still links to the ×3.
    assert.deepEqual(byEntry.get('2'), { action: 'claim', tick: ticks[0] });
    assert.deepEqual(byEntry.get('3'), { action: 'link', tick: ticks[2] });
    assert.deepEqual(byEntry.get('4'), { action: 'claim', tick: ticks[1] });
  }
  // If 999 is climb A, the retry finds no free tick: 5 + 1×3 + 5 + 5 = 18 again.
  assert.deepEqual(matchExistingTicks([firstOnA], [], new Map(), [firstOnA, second, third, fourth]), [
    { action: 'insert', reason: 'none' },
  ]);
});

void test('several yielding waiting entries take the pushed-out slots from the highest down', () => {
  // Native ×5, ×5 and ×3 on climb A. Projects ×5 on problem 999 (entries 1 and
  // 4, no catalogue climb yet); on A, ×5 (entries 2 and 6) and ×1 (3 and 5).
  const ticks = [tick('tick-5a', 'climb-a', 5), tick('tick-5b', 'climb-a', 5), tick('tick-3', 'climb-a', 3)];
  const onA = (entryId: number, attemptCount: number): ResolvedLogRow => ({
    row: row(entryId, 10, { attemptCount }),
    canonical: 'climb-a',
  });
  const pending = [onA(2, 5), onA(3, 1), onA(5, 1), onA(6, 5)];
  const waiting = [1, 4].map((entryId) => ({ row: row(entryId, 999, { attemptCount: 5 }) }));
  const [firstOnA, fourthOnA] = waiting.map(({ row: waitingRow }) => ({ row: waitingRow, canonical: 'climb-a' }));
  const all = [firstOnA, pending[0], pending[1], fourthOnA, pending[2], pending[3]];
  // In one run: 1 and 2 claim the ×5s, 3 links to the ×3, 4 to 6 are new: 24.
  assert.deepEqual(
    matchExistingTicks(all, ticks, new Map()).map(({ action }) => action),
    ['claim', 'claim', 'link', 'insert', 'insert', 'insert'],
  );
  for (const resolved of [pending, [...pending].reverse()]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, waiting);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // Entries 2 and 6 claim the ×5s. Entry 1 runs in entry 6's slot, the one a
    // single run pushes out first; entry 4 sits above entry 2, so it keeps its
    // own. Entry 3 still links to the ×3.
    assert.deepEqual(byEntry.get('2'), { action: 'claim', tick: ticks[0] });
    assert.deepEqual(byEntry.get('3'), { action: 'link', tick: ticks[2] });
    assert.deepEqual(byEntry.get('5'), { action: 'insert', reason: 'repeat' });
    assert.deepEqual(byEntry.get('6'), { action: 'claim', tick: ticks[1] });
  }
  // If 999 is climb A, the retry finds no free tick: 5 + 3 + 1 + 5 + 5 + 5 = 24.
  assert.deepEqual(
    matchExistingTicks([firstOnA, fourthOnA], [], new Map(), all).map(({ action }) => action),
    ['insert', 'insert'],
  );
});

void test('a yielding waiting entry leaves both identical exact ticks to the entries a single run gives them', () => {
  // Native ×1, ×1 and ×3 on climb A; Projects ×1 on problem 999 (entry 1, no
  // catalogue climb yet), then ×1, ×5 and ×1 on A (entries 2 to 4).
  const ticks = [tick('tick-1a', 'climb-a', 1), tick('tick-1b', 'climb-a', 1), tick('tick-3', 'climb-a', 3)];
  const pending = [2, 3, 4].map((entryId): ResolvedLogRow => {
    const attemptCount = entryId === 3 ? 5 : 1;
    return { row: row(entryId, 10, { attemptCount }), canonical: 'climb-a' };
  });
  const first = row(1, 999);
  const firstOnA: ResolvedLogRow = { row: first, canonical: 'climb-a' };
  // In one run: 1 and 2 claim the ×1s, 3 links to the ×3, 4 is a new ×1: 6.
  assert.deepEqual(
    matchExistingTicks([firstOnA, ...pending], ticks, new Map()).map(({ action }) => action),
    ['claim', 'claim', 'link', 'insert'],
  );
  for (const resolved of [pending, [...pending].reverse()]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, [{ row: first }]);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // Entries 2 and 4 claim the ×1s and entry 1 runs in entry 4's slot, so
    // entry 3 still links to the ×3 instead of adding its own ×5.
    assert.deepEqual(byEntry.get('2'), { action: 'claim', tick: ticks[0] });
    assert.deepEqual(byEntry.get('3'), { action: 'link', tick: ticks[2] });
    assert.deepEqual(byEntry.get('4'), { action: 'claim', tick: ticks[1] });
  }
  // If 999 is climb A, the retry finds no free tick: 1 + 3 + 1 + 1 = 6 again.
  assert.deepEqual(matchExistingTicks([firstOnA], [], new Map(), [firstOnA, ...pending]), [
    { action: 'insert', reason: 'none' },
  ]);
});

void test('a yielding waiting entry takes the slot of a higher waiting entry with a known climb', () => {
  // Native ×5, ×5 and ×3 on climb A. Projects ×5 on problem 999 (entry 1, no
  // catalogue climb yet), ×5 (entry 2) and ×1 (entry 3) on A, and ×5 on A not
  // yet catalogued at this setup (entry 4).
  const ticks = [tick('tick-5a', 'climb-a', 5), tick('tick-5b', 'climb-a', 5), tick('tick-3', 'climb-a', 3)];
  const second: ResolvedLogRow = { row: row(2, 10, { attemptCount: 5 }), canonical: 'climb-a' };
  const third: ResolvedLogRow = { row: row(3, 10), canonical: 'climb-a' };
  const first = row(1, 999, { attemptCount: 5 });
  const fourth = row(4, 10, { attemptCount: 5 });
  const firstOnA: ResolvedLogRow = { row: first, canonical: 'climb-a' };
  const fourthOnA: ResolvedLogRow = { row: fourth, canonical: 'climb-a' };
  const all = [firstOnA, second, third, fourthOnA];
  // In one run: 1 and 2 claim the ×5s, 3 links to the ×3, 4 is a new ×5: 18.
  assert.deepEqual(
    matchExistingTicks(all, ticks, new Map()).map(({ action }) => action),
    ['claim', 'claim', 'link', 'insert'],
  );
  const waiting: WaitingEntry[] = [{ row: first }, { row: fourth, canonical: 'climb-a' }];
  for (const resolved of [
    [second, third],
    [third, second],
  ]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, waiting);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // Entry 2 claims one ×5 and entry 4 holds the other. Entry 1 runs in entry
    // 4's slot, so entry 3 still links to the ×3.
    assert.deepEqual(byEntry.get('2'), { action: 'claim', tick: ticks[0] });
    assert.deepEqual(byEntry.get('3'), { action: 'link', tick: ticks[2] });
  }
  // Once both land on A, the retry claims the ×5 entry 4 held and adds one new
  // ×5: 5 + 3 + 5 + 5 = 18 again.
  assert.deepEqual(matchExistingTicks([firstOnA, fourthOnA], [ticks[1]], new Map(), all), [
    { action: 'claim', tick: ticks[1] },
    { action: 'insert', reason: 'repeat' },
  ]);
});

void test('a lone yielding waiting entry finds the tick it held in a retry with a tick still free', () => {
  // Native ×2, ×3, ×4, ×5 and ×5 on climb A; Projects ×5 on problem 999
  // (entry 1, no catalogue climb yet), ×5 (entry 2), ×1 (entry 3) and ×5
  // (entry 4) on A.
  const ticks = [
    tick('tick-2', 'climb-a', 2),
    tick('tick-3', 'climb-a', 3),
    tick('tick-4', 'climb-a', 4),
    tick('tick-5a', 'climb-a', 5),
    tick('tick-5b', 'climb-a', 5),
  ];
  const onA = (entryId: number, attemptCount: number): ResolvedLogRow => ({
    row: row(entryId, 10, { attemptCount }),
    canonical: 'climb-a',
  });
  const pending = [onA(2, 5), onA(3, 1), onA(4, 5)];
  const first = row(1, 999, { attemptCount: 5 });
  const firstOnA: ResolvedLogRow = { row: first, canonical: 'climb-a' };
  const all = [firstOnA, ...pending];
  // In one run: 1 and 2 claim the ×5s, 3 links to the ×2, 4 to the ×3, and
  // the ×4 stays native.
  assert.deepEqual(matchExistingTicks(all, ticks, new Map()), [
    { action: 'claim', tick: ticks[3] },
    { action: 'claim', tick: ticks[4] },
    { action: 'link', tick: ticks[0] },
    { action: 'link', tick: ticks[1] },
  ]);
  for (const resolved of [pending, [...pending].reverse()]) {
    const matches = matchExistingTicks(resolved, ticks, new Map(), resolved, [{ row: first }]);
    const byEntry = new Map(resolved.map((entry, index) => [entry.row.entryId, matches[index]]));
    // Entry 1 runs in entry 4's slot and holds the ×3, so entry 3 links to the ×2.
    assert.deepEqual(byEntry.get('2'), { action: 'claim', tick: ticks[3] });
    assert.deepEqual(byEntry.get('3'), { action: 'link', tick: ticks[0] });
    assert.deepEqual(byEntry.get('4'), { action: 'claim', tick: ticks[4] });
  }
  // If 999 is climb A, the retry sees the ×3 and the ×4 free and links to the
  // ×3, as the single run's entry 4 did, so the ×4 stays native in both.
  assert.deepEqual(matchExistingTicks([firstOnA], [ticks[1], ticks[2]], new Map(), all), [
    { action: 'link', tick: ticks[1] },
  ]);
});

void test('two waiting entries on one uncatalogued problem can split their totals differently', () => {
  // Documented limit. Native ×3 and ×5 on climb A; Projects ×5 and ×1 on
  // problem 999 (entries 1 and 2, no catalogue climb yet) and ×5 on A (entry 3).
  const ticks = [tick('tick-3', 'climb-a', 3), tick('tick-5', 'climb-a', 5)];
  const first = row(1, 999, { attemptCount: 5 });
  const second = row(2, 999);
  const third: ResolvedLogRow = { row: row(3, 10, { attemptCount: 5 }), canonical: 'climb-a' };
  const [firstOnA, secondOnA] = [first, second].map((waitingRow) => ({ row: waitingRow, canonical: 'climb-a' }));
  const all = [firstOnA, secondOnA, third];
  // In one run: 1 claims the ×5, 2 links to the ×3, 3 is a new ×5: 13.
  assert.deepEqual(matchExistingTicks(all, ticks, new Map()), [
    { action: 'claim', tick: ticks[1] },
    { action: 'link', tick: ticks[0] },
    { action: 'insert', reason: 'repeat' },
  ]);
  // Split: 3 claims the ×5. Entry 1 holds no tick and entry 2 holds the ×3.
  assert.deepEqual(matchExistingTicks([third], ticks, new Map(), [third], [{ row: first }, { row: second }]), [
    { action: 'claim', tick: ticks[1] },
  ]);
  // The retry no longer knows entry 1 gave its place to entry 3, so entry 1
  // links to the ×3 and entry 2 is a new ×1: 9. No tick is shared either way.
  assert.deepEqual(matchExistingTicks([firstOnA, secondOnA], [ticks[0]], new Map(), all), [
    { action: 'link', tick: ticks[0] },
    { action: 'insert', reason: 'repeat' },
  ]);
});

// A method variant and its twin share one canonical climb, so their ticks meet
// in one group. The ticks still carry the problem each was logged on.
const TWIN = catalogClimbUuid({ id: 20 });
const VARIANT = catalogClimbUuid({ id: 21 });
const LEGACY_VARIANT = legacyCatalogClimbUuid({ id: 21, angle: 40 });
const toTwin = new Map([
  [VARIANT, TWIN],
  [LEGACY_VARIANT, TWIN],
]);
const flashOn = (uuid: string, climbUuid: string): ExistingTick => ({ ...tick(uuid, climbUuid, 1), status: 'flash' });
const flashEntry = (entryId: number, problemId: number): ResolvedLogRow => ({
  row: row(entryId, problemId, { status: 'flash' }),
  canonical: TWIN,
});

void test('equal same-day matches pair each entry with the tick on its own problem', () => {
  for (const variantTickClimb of [VARIANT, LEGACY_VARIANT]) {
    for (const [twinUuid, variantUuid] of [
      ['aaa', 'zzz'],
      ['zzz', 'aaa'],
    ]) {
      const ticks = [flashOn(twinUuid, TWIN), flashOn(variantUuid, variantTickClimb)];
      for (const [variantId, twinId] of [
        [1, 2],
        [2, 1],
      ]) {
        const resolved = [flashEntry(variantId, 21), flashEntry(twinId, 20)];
        for (const order of [resolved, [...resolved].reverse()]) {
          const matches = matchExistingTicks(order, ticks, toTwin);
          const byProblem = new Map(order.map((entry, index) => [entry.row.problemId, matches[index]]));
          assert.deepEqual(byProblem.get(21), { action: 'claim', tick: ticks[1] }, variantTickClimb);
          assert.deepEqual(byProblem.get(20), { action: 'claim', tick: ticks[0] }, variantTickClimb);
        }
      }
      // The variant's entry alone takes the tick on its own problem too.
      assert.deepEqual(matchExistingTicks([flashEntry(1, 21)], ticks, toTwin), [{ action: 'claim', tick: ticks[1] }]);
    }
  }
});

void test('the own-problem preference never changes which entries pair', () => {
  // One flash on the variant; flashes on the twin (entry 1) and variant (entry 2).
  const ticks = [flashOn('aaa', VARIANT)];
  const resolved = [flashEntry(1, 20), flashEntry(2, 21)];
  assert.deepEqual(matchExistingTicks(resolved, ticks, toTwin), [
    { action: 'claim', tick: ticks[0] },
    { action: 'insert', reason: 'repeat' },
  ]);
  // An agreeing tick still comes before one on the entry's own problem.
  const attempts = [tick('aaa', VARIANT, 1), tick('zzz', TWIN, 3)];
  const projects: ResolvedLogRow[] = [
    { row: row(1, 21, { attemptCount: 3 }), canonical: TWIN },
    { row: row(2, 20, { attemptCount: 1 }), canonical: TWIN },
  ];
  assert.deepEqual(matchExistingTicks(projects, attempts, toTwin), [
    { action: 'claim', tick: attempts[1] },
    { action: 'claim', tick: attempts[0] },
  ]);
  // Among same-status links, the one on its own problem: the variant's ×3 takes
  // the variant's ×1, not the twin's ×2 the uuid order would give it.
  const sends = [tick('aaa', TWIN, 2), tick('zzz', VARIANT, 1)].map((send) => ({ ...send, status: 'send' }));
  const sent: ResolvedLogRow[] = [
    { row: row(1, 21, { status: 'send', attemptCount: 3 }), canonical: TWIN },
    { row: row(2, 20, { status: 'send', attemptCount: 4 }), canonical: TWIN },
  ];
  assert.deepEqual(matchExistingTicks(sent, sends, toTwin), [
    { action: 'link', tick: sends[1] },
    { action: 'link', tick: sends[0] },
  ]);
});
