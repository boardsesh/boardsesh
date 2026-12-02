import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  NEW_BENCHMARKS_MIN_MARKS,
  NEW_BENCHMARKS_PLAYLIST_SIZE,
  boardLayoutLabel,
  newBenchmarksPlaylistKey,
  newBenchmarksPlaylistName,
  planNewBenchmarkPlaylists,
  type ExistingNewBenchmarksPlaylist,
  type NewBenchmarkMark,
} from '../playlists';

const DAY_MS = 24 * 60 * 60 * 1000;
const NEWEST = new Date('2026-12-02T06:00:00.000Z');

/** `count` marks on one layout and angle, newest first: climb-0 is the newest. */
function marks(count: number, overrides: Partial<NewBenchmarkMark> = {}, prefix = 'climb'): NewBenchmarkMark[] {
  return Array.from({ length: count }, (_, index) => ({
    boardType: 'tension',
    layoutId: 11,
    angle: 40,
    climbUuid: `${prefix}-${String(index).padStart(3, '0')}`,
    firstMarkedAt: new Date(NEWEST.getTime() - index * DAY_MS),
    ...overrides,
  }));
}

describe('newBenchmarksPlaylistName', () => {
  it("uses Kilter's own word and every other board's", () => {
    assert.equal(newBenchmarksPlaylistName('kilter', 1, 40), 'New Verified climbs · Kilter Board Original @ 40°');
    assert.equal(newBenchmarksPlaylistName('tension', 11, 40), 'New benchmarks · Tension Board 2 Spray @ 40°');
    assert.equal(newBenchmarksPlaylistName('moonboard', 2, 40), 'New benchmarks · MoonBoard 2016 @ 40°');
  });

  it('prefixes the board only when the layout name does not already say it', () => {
    assert.equal(boardLayoutLabel('tension', 9), 'Tension Original Layout');
    assert.equal(boardLayoutLabel('soill', 1), 'So iLL Summer 2024');
    assert.equal(boardLayoutLabel('grasshopper', 1), 'Grasshopper 2020');
    assert.equal(boardLayoutLabel('decoy', 2), 'Decoy Dungeon Trainer');
  });

  it('falls back to the layout id for an unknown layout', () => {
    assert.equal(boardLayoutLabel('tension', 999), 'Tension layout 999');
  });
});

describe('planNewBenchmarkPlaylists', () => {
  it('keys a playlist by board, layout and angle', () => {
    assert.equal(newBenchmarksPlaylistKey('kilter', 1, 40), 'new-benchmarks:kilter:1:40');
  });

  it(`publishes a layout and angle with ${NEW_BENCHMARKS_MIN_MARKS} new marks and skips one with fewer`, () => {
    const plan = planNewBenchmarkPlaylists(
      [...marks(NEW_BENCHMARKS_MIN_MARKS), ...marks(NEW_BENCHMARKS_MIN_MARKS - 1, { angle: 25 }, 'steep')],
      [],
    );
    assert.deepEqual(
      plan.writes.map((write) => [write.key, write.climbUuids.length]),
      [['new-benchmarks:tension:11:40', 5]],
    );
    assert.deepEqual(plan.belowMinimum, ['new-benchmarks:tension:11:25']);
  });

  it('holds the newest 100, newest first, with no time cutoff', () => {
    const plan = planNewBenchmarkPlaylists(marks(130).reverse(), []);
    const [write] = plan.writes;
    assert.equal(write.markCount, 130);
    assert.equal(write.climbUuids.length, NEW_BENCHMARKS_PLAYLIST_SIZE);
    assert.equal(write.climbUuids[0], 'climb-000');
    assert.equal(write.climbUuids[99], 'climb-099');
  });

  it('breaks a tie on the date by climb uuid, so the order is stable', () => {
    const sameDay = marks(5).map((mark) => ({ ...mark, firstMarkedAt: NEWEST }));
    const plan = planNewBenchmarkPlaylists([...sameDay].reverse(), []);
    assert.deepEqual(plan.writes[0].climbUuids, ['climb-000', 'climb-001', 'climb-002', 'climb-003', 'climb-004']);
  });

  it('leaves a playlist that already matches alone', () => {
    const current = marks(6);
    const existing: ExistingNewBenchmarksPlaylist = {
      id: 7n,
      key: 'new-benchmarks:tension:11:40',
      name: 'New benchmarks · Tension Board 2 Spray @ 40°',
      isPublic: true,
      climbUuids: current.map((mark) => mark.climbUuid),
    };
    const plan = planNewBenchmarkPlaylists(current, [existing]);
    assert.deepEqual(plan, { writes: [], unchanged: [existing.key], belowMinimum: [], unpublish: [] });
  });

  it('keeps refreshing an existing playlist that dropped under the minimum', () => {
    const existing: ExistingNewBenchmarksPlaylist = {
      id: 7n,
      key: 'new-benchmarks:tension:11:40',
      name: 'New benchmarks · Tension Board 2 Spray @ 40°',
      isPublic: true,
      climbUuids: marks(5).map((mark) => mark.climbUuid),
    };
    const plan = planNewBenchmarkPlaylists(marks(2), [existing]);
    assert.deepEqual(plan.writes[0].climbUuids, ['climb-000', 'climb-001']);
  });

  it('republishes an unpublished playlist when marks come back', () => {
    const existing: ExistingNewBenchmarksPlaylist = {
      id: 7n,
      key: 'new-benchmarks:tension:11:40',
      name: 'New benchmarks · Tension Board 2 Spray @ 40°',
      isPublic: false,
      climbUuids: marks(5).map((mark) => mark.climbUuid),
    };
    assert.equal(planNewBenchmarkPlaylists(marks(5), [existing]).writes.length, 1);
  });

  it('unpublishes a public playlist with no new mark left', () => {
    const existing: ExistingNewBenchmarksPlaylist[] = [
      { id: 7n, key: 'new-benchmarks:tension:11:40', name: 'x', isPublic: true, climbUuids: ['a'] },
      { id: 8n, key: 'new-benchmarks:tension:11:25', name: 'y', isPublic: false, climbUuids: ['b'] },
    ];
    const plan = planNewBenchmarkPlaylists([], existing);
    assert.deepEqual(plan.unpublish, [{ id: 7n, key: 'new-benchmarks:tension:11:40' }]);
  });
});
