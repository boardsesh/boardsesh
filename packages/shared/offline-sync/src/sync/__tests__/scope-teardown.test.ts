// Scope-teardown coverage against the REAL client DDL (node:sqlite — the same
// engine expo-sqlite uses), so the json_each size filtering, the semi-join deletes,
// and the marker cleanup all run for real with no mocking of the SQLite layer.
//
// Migrations are run rather than exec'ing SCHEMA_STATEMENTS: board_climb_grades only
// exists from migration 4, so a schema-only fixture wouldn't have the table this
// module deletes from.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { removeBoardScopeData, scopeSyncMetaKeys, getScopeUsage } from '../scope-teardown';
import { getCheckpoint, setCheckpoint, DELETIONS_CHECKPOINT_KEY, isScopeDownloadComplete } from '../checkpoints';
import { BOARD_DATA_TABLES } from '../table-config';
import { runMigrations } from '../../db/migrations';
import { ensureMutationQueueTable } from '../../mutation-queue/schema';
import {
  climbMutationEntityKey,
  enqueue,
  hasPendingClimbWritesForScope,
  markDeadLetter,
  peekPending,
} from '../../mutation-queue/queue';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import type { OfflineBoardScope } from '../../offline-board-key';

const KILTER_12X12: OfflineBoardScope = { boardType: 'kilter', layoutId: 1, sizeId: 5 };
const KILTER_8X12: OfflineBoardScope = { boardType: 'kilter', layoutId: 1, sizeId: 7 };
const MOONBOARD_A: OfflineBoardScope = { boardType: 'moonboard', layoutId: 1, sizeId: 1 };
const MOONBOARD_B: OfflineBoardScope = { boardType: 'moonboard', layoutId: 1, sizeId: 2 };

let db: TestSqliteDb;

async function insertClimb(params: {
  uuid: string;
  boardType?: string;
  layoutId?: number;
  /** null models a board row that belongs to no scope (the bundled seed that produced them was removed in #3646). */
  compatibleSizeIds: number[] | null;
}): Promise<void> {
  await db.runAsync(
    `INSERT INTO board_climbs
      (uuid, board_type, layout_id, name, is_draft, is_listed, compatible_size_ids, updated_at, sync_seq)
     VALUES (?, ?, ?, ?, 0, 1, ?, '2026-06-01T00:00:00Z', 1)`,
    [
      params.uuid,
      params.boardType ?? 'kilter',
      params.layoutId ?? 1,
      params.uuid,
      params.compatibleSizeIds === null ? null : JSON.stringify(params.compatibleSizeIds),
    ],
  );
}

async function insertStats(climbUuid: string, boardType = 'kilter', angle = 40): Promise<void> {
  await db.runAsync(
    `INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, updated_at, sync_seq)
     VALUES (?, ?, ?, 15, '2026-06-01T00:00:00Z', 1)`,
    [boardType, climbUuid, angle],
  );
}

async function insertGrade(climbUuid: string, boardType = 'kilter', angle = 40): Promise<void> {
  await db.runAsync(
    `INSERT INTO board_climb_grades (board_type, climb_uuid, angle, local_grade, computed_at, sync_seq)
     VALUES (?, ?, ?, '7A', '2026-06-01T00:00:00Z', 1)`,
    [boardType, climbUuid, angle],
  );
}

async function climbUuids(): Promise<string[]> {
  const rows = await db.getAllAsync<{ uuid: string }>('SELECT uuid FROM board_climbs ORDER BY uuid');
  return rows.map((row) => row.uuid);
}

async function countOf(table: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return row?.n ?? 0;
}

beforeEach(async () => {
  db = createTestDatabase();
  await ensureMutationQueueTable(db);
  await runMigrations(db);
});

afterEach(() => {
  db.close();
});

describe('removeBoardScopeData — which rows go', () => {
  it.each(['pending', 'dead_letter'])(
    'preserves a spray wall and its markers while a climb write is %s',
    async (status) => {
      const scope = { boardType: 'spray', layoutId: 7, sizeId: 7 };
      await insertClimb({ uuid: 'unsynced', boardType: 'spray', layoutId: 7, compatibleSizeIds: [7] });
      const checkpointKey = 'checkpoint:board_climbs:spray:7:7';
      const checkpoint = { updatedAt: '2026-06-01T00:00:00Z', syncSeq: '1' };
      await setCheckpoint(db, checkpointKey, checkpoint);
      await enqueue(db, 'board_climbs', 'create', { uuid: 'unsynced', layoutId: 7 }, 'create', {
        entityKey: climbMutationEntityKey('spray', 'unsynced'),
      });
      if (status === 'dead_letter') {
        await markDeadLetter(db, (await peekPending(db))[0].id, 'Needs repair');
      }
      expect(await hasPendingClimbWritesForScope(db, scope)).toBe(true);
      expect(await hasPendingClimbWritesForScope(db, { ...scope, layoutId: 8 })).toBe(false);
      await expect(removeBoardScopeData({ db, scope, scopeKey: 'spray:7:7', retainedScopes: [] })).rejects.toThrow(
        'Sync or repair',
      );
      expect(await climbUuids()).toEqual(['unsynced']);
      expect(await getCheckpoint(db, checkpointKey)).toEqual(checkpoint);
      expect(await countOf('pending_mutations')).toBe(1);
    },
  );

  // The most important case in this file. board_climbs rows are shared across sizes
  // of a layout, so removing one size must not gut the other.
  it('keeps rows a retained sibling size still needs', async () => {
    await insertClimb({ uuid: 'shared-5-and-7', compatibleSizeIds: [5, 7] });
    await insertClimb({ uuid: 'only-5', compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'only-7', compatibleSizeIds: [7] });

    await removeBoardScopeData({
      db,
      scope: KILTER_12X12,
      scopeKey: 'kilter:1:5',
      retainedScopes: [KILTER_8X12],
    });

    expect(await climbUuids()).toEqual(['only-7', 'shared-5-and-7']);
  });

  it('takes the whole layout when nothing is retained', async () => {
    await insertClimb({ uuid: 'shared-5-and-7', compatibleSizeIds: [5, 7] });
    await insertClimb({ uuid: 'only-5', compatibleSizeIds: [5] });

    const result = await removeBoardScopeData({
      db,
      scope: KILTER_12X12,
      scopeKey: 'kilter:1:5',
      retainedScopes: [],
    });

    expect(await climbUuids()).toEqual([]);
    expect(result.removedAnyRows).toBe(true);
  });

  it('leaves other layouts and other board types alone', async () => {
    await insertClimb({ uuid: 'target', compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'other-layout', layoutId: 2, compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'other-board', boardType: 'tension', compatibleSizeIds: [5] });

    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [] });

    expect(await climbUuids()).toEqual(['other-board', 'other-layout']);
  });

  // Defensive: no code path produces NULL-size board rows today (the bundled seed
  // that copied rows with no scope predicate was removed in #3646). If any ever
  // appear they belong to no scope and no read path reaches them, so reclaiming
  // them is the point.
  it('removes NULL compatible_size_ids rows, which belong to no scope', async () => {
    await insertClimb({ uuid: 'null-size', compatibleSizeIds: null });

    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [] });

    expect(await climbUuids()).toEqual([]);
  });

  // MoonBoard isn't size-scoped, so its scopes of one layout cover an identical row
  // set. Without the guard, the predicate would drop the size clause and delete the
  // whole layout out from under the retained board.
  it('deletes nothing for MoonBoard when a sibling scope is retained', async () => {
    await insertClimb({ uuid: 'moon-climb', boardType: 'moonboard', compatibleSizeIds: null });

    const result = await removeBoardScopeData({
      db,
      scope: MOONBOARD_A,
      scopeKey: 'moonboard:1:1',
      retainedScopes: [MOONBOARD_B],
    });

    expect(result.removedAnyRows).toBe(false);
    expect(await climbUuids()).toEqual(['moon-climb']);
  });

  it('deletes MoonBoard rows when nothing is retained', async () => {
    await insertClimb({ uuid: 'moon-climb', boardType: 'moonboard', compatibleSizeIds: null });

    await removeBoardScopeData({ db, scope: MOONBOARD_A, scopeKey: 'moonboard:1:1', retainedScopes: [] });

    expect(await climbUuids()).toEqual([]);
  });
});

describe('removeBoardScopeData — child tables', () => {
  // Regression guard for the delete ORDER. The stats/grades deletes resolve a
  // subquery against board_climbs, so deleting climbs first would silently delete
  // nothing from them. Flip the three statements and this must go red.
  it('deletes stats and grades of the removed climbs', async () => {
    await insertClimb({ uuid: 'going', compatibleSizeIds: [5] });
    await insertStats('going');
    await insertGrade('going');

    const result = await removeBoardScopeData({
      db,
      scope: KILTER_12X12,
      scopeKey: 'kilter:1:5',
      retainedScopes: [],
    });

    expect(await countOf('board_climb_stats')).toBe(0);
    expect(await countOf('board_climb_grades')).toBe(0);
    expect(result.statsDeleted).toBe(1);
    expect(result.gradesDeleted).toBe(1);
  });

  it('keeps stats and grades belonging to a retained size', async () => {
    await insertClimb({ uuid: 'only-5', compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'only-7', compatibleSizeIds: [7] });
    await insertStats('only-5');
    await insertStats('only-7');
    await insertGrade('only-5');
    // Same board_type and angle as the removed climb's grade — only the removed
    // climb's row may go, since grades carry no layout/size column of their own.
    await insertGrade('only-7');

    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [KILTER_8X12] });

    const stats = await db.getAllAsync<{ climb_uuid: string }>('SELECT climb_uuid FROM board_climb_stats');
    const grades = await db.getAllAsync<{ climb_uuid: string }>('SELECT climb_uuid FROM board_climb_grades');
    expect(stats.map((row) => row.climb_uuid)).toEqual(['only-7']);
    expect(grades.map((row) => row.climb_uuid)).toEqual(['only-7']);
  });

  // The targeted IN-subquery (rather than a board_type-wide orphan sweep) is what
  // makes this safe: a scope mid-crawl has stats whose climbs haven't landed yet, and
  // a sweep would delete them while their checkpoints stayed advanced — permanently
  // losing rows in a board the user never asked to remove.
  it('leaves a concurrently-downloading scope’s parentless stats untouched', async () => {
    await insertClimb({ uuid: 'going', compatibleSizeIds: [5] });
    await insertStats('going');
    // Scope kilter:1:7 is mid-download: stats landed, its climbs have not.
    await insertStats('climb-not-pulled-yet');

    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [KILTER_8X12] });

    const stats = await db.getAllAsync<{ climb_uuid: string }>('SELECT climb_uuid FROM board_climb_stats');
    expect(stats.map((row) => row.climb_uuid)).toEqual(['climb-not-pulled-yet']);
  });
});

describe('removeBoardScopeData — markers', () => {
  async function seedMarkers(scopeKey: string): Promise<void> {
    for (const table of BOARD_DATA_TABLES) {
      await setCheckpoint(db, `checkpoint:${table}:${scopeKey}`, { updatedAt: '2026-06-01T00:00:00Z', syncSeq: '9' });
      await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
        `schema-refresh:${table}:${scopeKey}`,
        JSON.stringify({ revision: 1, complete: true }),
      ]);
    }
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `scope-complete:${scopeKey}`,
      '1',
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `scope-started:${scopeKey}`,
      '1',
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `bootstrap-attempts:${scopeKey}`,
      '2',
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `bootstrap-attempts-healed:${scopeKey}`,
      '1',
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `bootstrap-done:${scopeKey}`,
      '1',
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `holds-index:${scopeKey}`,
      JSON.stringify({ updatedAt: '2026-06-01T00:00:00Z', syncSeq: 9 }),
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `bootstrap-paged-fallback:${scopeKey}`,
      '1',
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `bootstrap-retry:${scopeKey}`,
      JSON.stringify({ transportFailures: 3, structuralFailures: 2, retryAfter: 1_800_000_000_000 }),
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `scope-download-started:${scopeKey}`,
      String(Date.now()),
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `reused-import-failed:${scopeKey}`,
      '2026-08-11T02:00:00Z',
    ]);
    await db.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `grades-bootstrap-attempts:${scopeKey}`,
      '1',
    ]);
  }

  // Rows and markers must die together. A surviving checkpoint means the strict `>`
  // delta pull resumes past the deleted rows and never revisits them, and a surviving
  // scope-complete marker makes local-first search serve the remnant as if it were the
  // whole catalog.
  it('clears every marker describing the scope', async () => {
    await insertClimb({ uuid: 'going', compatibleSizeIds: [5] });
    await seedMarkers('kilter:1:5');

    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [] });

    for (const key of scopeSyncMetaKeys('kilter:1:5')) {
      const row = await db.getFirstAsync<{ key: string }>('SELECT key FROM sync_meta WHERE key = ?', [key]);
      expect(row, `${key} should be gone`).toBeNull();
    }
    expect(await isScopeDownloadComplete(db, 'kilter:1:5')).toBe(false);
  });

  it('leaves a sibling scope’s markers intact', async () => {
    await insertClimb({ uuid: 'only-5', compatibleSizeIds: [5] });
    await seedMarkers('kilter:1:5');
    await seedMarkers('kilter:1:7');

    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [KILTER_8X12] });

    for (const key of scopeSyncMetaKeys('kilter:1:7')) {
      // The one deliberate exception: the holds index's postings are per LAYOUT,
      // so the teardown clears the whole layout's index and every sibling's
      // watermark, and the sibling rebuilds on its next cycle.
      if (key === 'holds-index:kilter:1:7') {
        continue;
      }
      const row = await db.getFirstAsync<{ key: string }>('SELECT key FROM sync_meta WHERE key = ?', [key]);
      expect(row, `${key} should survive`).not.toBeNull();
    }
    expect(await db.getFirstAsync('SELECT key FROM sync_meta WHERE key = ?', ['holds-index:kilter:1:7'])).toBeNull();
  });

  // Guards against anyone "tidying" the exact-key list into a LIKE 'checkpoint:%'
  // pattern, which would swallow the single global deletions cursor.
  it('never touches the global deletions checkpoint', async () => {
    const deletionsCursor = { updatedAt: '2026-06-05T00:00:00Z', syncSeq: '42' };
    await setCheckpoint(db, DELETIONS_CHECKPOINT_KEY, deletionsCursor);
    await insertClimb({ uuid: 'going', compatibleSizeIds: [5] });

    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [] });

    expect(await getCheckpoint(db, DELETIONS_CHECKPOINT_KEY)).toEqual(deletionsCursor);
  });

  // The checkpoint keys are derived from BOARD_DATA_TABLES, so a future per-board
  // table can't silently leave its checkpoint behind — the gap board_climb_grades
  // already fell through once.
  //
  // Spelled out as an exact set rather than a count: this is the specification of
  // what "a scope's downloaded state" consists of. Adding a marker here should mean
  // deliberately updating this list (and `seedMarkers` above, which proves the
  // teardown actually clears each one), not nudging a magic number.
  it('includes exactly the scope checkpoints, refresh state, and lifecycle markers', async () => {
    const keys = scopeSyncMetaKeys('kilter:1:5');

    expect(new Set(keys)).toEqual(
      new Set([
        'checkpoint:board_climbs:kilter:1:5',
        'checkpoint:board_climb_stats:kilter:1:5',
        'checkpoint:board_climb_grades:kilter:1:5',
        // The spray wall mirrored for this scope (#5448). Derived from
        // BOARD_DATA_TABLES like the three above, so it is here for every scope
        // key and not only a spray one — teardown deleting a key that was never
        // written costs nothing, and the alternative is a per-table branch that
        // is exactly how board_climb_grades' checkpoint got left behind once.
        'checkpoint:spray_walls:kilter:1:5',
        'schema-refresh:board_climbs:kilter:1:5',
        'schema-refresh:board_climb_stats:kilter:1:5',
        'schema-refresh:board_climb_grades:kilter:1:5',
        'schema-refresh:spray_walls:kilter:1:5',
        'scope-complete:kilter:1:5',
        // Its Started twin: leaving this behind would drop a re-added board out
        // of the download funnel forever (issue #4316).
        'scope-started:kilter:1:5',
        'bootstrap-attempts:kilter:1:5',
        'bootstrap-attempts-healed:kilter:1:5',
        'bootstrap-done:kilter:1:5',
        'bootstrap-paged-fallback:kilter:1:5',
        'bootstrap-retry:kilter:1:5',
        'scope-download-started:kilter:1:5',
        'reused-import-failed:kilter:1:5',
        'grades-bootstrap-attempts:kilter:1:5',
        // The device-derived holds index's watermark: a re-download re-imports
        // climbs with their old sync_seq, which a surviving one would skip.
        'holds-index:kilter:1:5',
      ]),
    );
  });

  // Removing a downloaded spray wall (#5448). The wall's row lives in
  // `spray_walls`, and its photograph lives in a directory no sweeper walks — so
  // a teardown that took only the climbs would leave the whole wall behind:
  // holds, geometry, name, and a multi-megabyte JPEG nothing on disk names.
  describe('the spray wall', () => {
    const SPRAY_WALL: OfflineBoardScope = { boardType: 'spray', layoutId: 4, sizeId: 4 };

    async function insertWall(layoutId: number, photoKey: string | null): Promise<void> {
      await db.runAsync(
        `INSERT INTO spray_walls (layout_id, board_uuid, name, photo_key, updated_at, sync_seq)
         VALUES (?, ?, ?, ?, '2026-06-01T00:00:00Z', 1)`,
        [layoutId, `board-${layoutId}`, `Wall ${layoutId}`, photoKey],
      );
    }

    const wallLayoutIds = async () =>
      (await db.getAllAsync<{ layout_id: number }>('SELECT layout_id FROM spray_walls ORDER BY layout_id')).map(
        (row) => row.layout_id,
      );

    it('deletes the wall row and hands its photo key to the platform', async () => {
      await insertWall(4, 'spray-walls/wall-4/photo-2.jpg');
      await insertClimb({ uuid: 'wall-climb', boardType: 'spray', layoutId: 4, compatibleSizeIds: [4] });
      const removedPhotos: string[] = [];

      const result = await removeBoardScopeData({
        db,
        scope: SPRAY_WALL,
        scopeKey: 'spray:4:4',
        retainedScopes: [],
        removeSprayPhoto: (photoKey) => {
          removedPhotos.push(photoKey);
        },
      });

      expect(await wallLayoutIds()).toEqual([]);
      expect(result.sprayWallsDeleted).toBe(1);
      expect(removedPhotos).toEqual(['spray-walls/wall-4/photo-2.jpg']);
    });

    it('counts the wall towards removedAnyRows even with no climbs on it', async () => {
      // A wall downloaded before anybody set a climb on it is still a download to
      // reclaim, and `removedAnyRows: false` is what the caller reads as "nothing
      // happened".
      await insertWall(4, null);

      const result = await removeBoardScopeData({
        db,
        scope: SPRAY_WALL,
        scopeKey: 'spray:4:4',
        retainedScopes: [],
      });

      expect(result.sprayWallsDeleted).toBe(1);
      expect(result.removedAnyRows).toBe(true);
    });

    it('never touches a wall when a CATALOGUE scope sharing its layout number is removed', async () => {
      // `spray_walls.layout_id` is the spray sequence's id space. Kilter layout 1
      // and wall 1 are different things, and an unguarded delete would take a
      // climber's wall off the phone because they removed an unrelated board.
      await insertWall(1, 'spray-walls/wall-1/photo-1.jpg');
      const removedPhotos: string[] = [];

      const result = await removeBoardScopeData({
        db,
        scope: KILTER_12X12,
        scopeKey: 'kilter:1:5',
        retainedScopes: [],
        removeSprayPhoto: (photoKey) => {
          removedPhotos.push(photoKey);
        },
      });

      expect(await wallLayoutIds()).toEqual([1]);
      expect(result.sprayWallsDeleted).toBe(0);
      expect(removedPhotos).toEqual([]);
    });

    it('removes only the wall being torn down', async () => {
      await insertWall(4, 'spray-walls/wall-4/photo-1.jpg');
      await insertWall(5, 'spray-walls/wall-5/photo-1.jpg');

      await removeBoardScopeData({ db, scope: SPRAY_WALL, scopeKey: 'spray:4:4', retainedScopes: [] });

      expect(await wallLayoutIds()).toEqual([5]);
    });

    it('still deletes the row when the platform has no photo store', async () => {
      // Web, and every caller that did not pass the seam. The bytes are not there
      // to delete; the row must go regardless.
      await insertWall(4, 'spray-walls/wall-4/photo-1.jpg');

      const result = await removeBoardScopeData({ db, scope: SPRAY_WALL, scopeKey: 'spray:4:4', retainedScopes: [] });

      expect(await wallLayoutIds()).toEqual([]);
      expect(result.sprayWallsDeleted).toBe(1);
    });

    it('does not fail the teardown when the photo delete throws', async () => {
      // The row is already committed. A filesystem error must not turn a
      // completed removal into a rejected promise the caller reports as failure.
      await insertWall(4, 'spray-walls/wall-4/photo-1.jpg');

      const result = await removeBoardScopeData({
        db,
        scope: SPRAY_WALL,
        scopeKey: 'spray:4:4',
        retainedScopes: [],
        removeSprayPhoto: () => {
          throw new Error('disk is read-only');
        },
      });

      expect(result.sprayWallsDeleted).toBe(1);
      expect(await wallLayoutIds()).toEqual([]);
    });
  });

  // The caller removes the MMKV setting before calling this, so a crash in between
  // leaves rows to re-reap on the next attempt.
  it('is idempotent', async () => {
    await insertClimb({ uuid: 'going', compatibleSizeIds: [5] });
    await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [] });

    const second = await removeBoardScopeData({ db, scope: KILTER_12X12, scopeKey: 'kilter:1:5', retainedScopes: [] });

    expect(second.removedAnyRows).toBe(false);
    expect(second.climbsDeleted).toBe(0);
  });
});

describe('getScopeUsage', () => {
  it('counts only the climbs in each scope', async () => {
    await insertClimb({ uuid: 'shared', compatibleSizeIds: [5, 7] });
    await insertClimb({ uuid: 'only-5', compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'only-7', compatibleSizeIds: [7] });

    const usage = await getScopeUsage(db, [
      { scope: KILTER_12X12, scopeKey: 'kilter:1:5' },
      { scope: KILTER_8X12, scopeKey: 'kilter:1:7' },
    ]);

    expect(usage.map((entry) => entry.climbCount)).toEqual([2, 2]);
    // The shared row is counted by both scopes, so the parts sum to more than the
    // whole. The UI must never present these as adding up to the total.
    expect(usage[0].climbCount + usage[1].climbCount).toBeGreaterThan(await countOf('board_climbs'));
  });

  it('reports zero bytes rather than dividing by zero on an empty catalog', async () => {
    const usage = await getScopeUsage(db, [{ scope: KILTER_12X12, scopeKey: 'kilter:1:5' }]);

    expect(usage[0]).toMatchObject({ climbCount: 0, estimatedBytes: 0 });
  });

  // The apportionment: a scope's share of board_climbs stands in for its share of
  // used pages. Asserted as a ratio rather than a byte count, since the absolute
  // figure depends on SQLite's page size and the fixture's own overhead.
  it('apportions bytes in proportion to each scope’s share of the catalog', async () => {
    // 3 of 4 climbs are in the kilter:1:5 scope; the 4th is another layout entirely.
    await insertClimb({ uuid: 'a', compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'b', compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'c', compatibleSizeIds: [5] });
    await insertClimb({ uuid: 'other-layout', layoutId: 2, compatibleSizeIds: [5] });

    const [scoped, otherLayout] = await getScopeUsage(db, [
      { scope: KILTER_12X12, scopeKey: 'kilter:1:5' },
      { scope: { boardType: 'kilter', layoutId: 2, sizeId: 5 }, scopeKey: 'kilter:2:5' },
    ]);

    expect(scoped.climbCount).toBe(3);
    expect(otherLayout.climbCount).toBe(1);
    expect(scoped.estimatedBytes).toBeGreaterThan(0);
    // Three times the rows, so ~three times the bytes.
    expect(scoped.estimatedBytes).toBeCloseTo(otherLayout.estimatedBytes * 3, -1);
  });

  it('excludes freelist pages from the bytes it apportions', async () => {
    await insertClimb({ uuid: 'a', compatibleSizeIds: [5] });
    const [before] = await getScopeUsage(db, [{ scope: KILTER_12X12, scopeKey: 'kilter:1:5' }]);

    // A scope holding every remaining row is apportioned every USED byte — so the
    // estimate must track live pages, never the file's high-water mark.
    expect(before.estimatedBytes).toBeGreaterThan(0);
    const pageSize = await db.getFirstAsync<{ page_size: number }>('PRAGMA page_size');
    const pageCount = await db.getFirstAsync<{ page_count: number }>('PRAGMA page_count');
    const freelist = await db.getFirstAsync<{ freelist_count: number }>('PRAGMA freelist_count');
    const usedBytes = ((pageCount?.page_count ?? 0) - (freelist?.freelist_count ?? 0)) * (pageSize?.page_size ?? 0);
    expect(before.estimatedBytes).toBe(usedBytes);
  });
});
