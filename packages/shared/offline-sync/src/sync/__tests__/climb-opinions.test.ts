import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSchemaCompatibility, runMigrations } from '../../db/migrations';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { enqueue } from '../../mutation-queue/queue';
import { markOpinionCoverage, writeLocalClimbOpinion } from '../climb-opinions';
import { clearLocalUserId, stampLocalUserId } from '../local-user-owner';
import { buildMultiRowInsertSql } from '../pull-write';
import { TABLE_CONFIGS } from '../table-config';

const key = { boardType: 'kilter', climbUuid: 'problem', angle: 40 };
const before = '2026-11-05T01:20:30.023Z';
const after = '2026-11-05T01:20:30.024Z';
let db: TestSqliteDb;
beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
});
afterEach(() => db.close());

describe('offline climb opinions', () => {
  it('preserves a pending withdrawal when a delayed pull also carries a newer grade', async () => {
    await writeLocalClimbOpinion(db, 'owner', { ...key, qualityEdited: true, quality: null }, after);
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      { ...key, qualityEdited: true, quality: null, opinionAt: after },
      'tick',
    );
    const pullSql = buildMultiRowInsertSql('board_climb_ratings', TABLE_CONFIGS.board_climb_ratings.localColumns, 1);
    await db.runAsync(pullSql, ['owner', 'kilter', 'problem', 40, 3, 22, before, after, after]);
    expect(await db.getFirstAsync('SELECT * FROM board_climb_ratings')).toMatchObject({
      quality: null,
      difficulty: 22,
      rating_updated_at: after,
      difficulty_updated_at: after,
    });
    await db.runAsync("DELETE FROM pending_mutations WHERE idempotency_key = 'tick'");
    await db.runAsync(pullSql, ['owner', 'kilter', 'problem', 40, 3, 22, before, after, after]);
    expect(await db.getFirstAsync('SELECT quality, rating_updated_at FROM board_climb_ratings')).toEqual({
      quality: 3,
      rating_updated_at: before,
    });
  });

  it('protects both fields at the source of a pending last-tick move', async () => {
    await writeLocalClimbOpinion(db, 'owner', { ...key, qualityEdited: true, difficultyEdited: true }, after);
    await enqueue(db, 'boardsesh_ticks', 'update', { ...key, angle: 45, vacatedAngle: 40, opinionAt: after }, 'move');
    const pull = buildMultiRowInsertSql('board_climb_ratings', TABLE_CONFIGS.board_climb_ratings.localColumns, 1);
    await db.runAsync(pull, ['owner', 'kilter', 'problem', 40, 5, 22, before, before, before]);
    expect(await db.getFirstAsync('SELECT quality,difficulty FROM board_climb_ratings')).toEqual({
      quality: null,
      difficulty: null,
    });
  });

  it('protects a pending edit and its twins from stale pulls until acknowledgement', async () => {
    const pull = buildMultiRowInsertSql('boardsesh_ticks', ['uuid', 'quality'], 3);
    const qualities = () => db.getAllAsync('SELECT quality FROM boardsesh_ticks ORDER BY uuid');
    await db.runAsync(pull, ['one', 2, 'twin', 2, 'unrelated', 3]);
    await enqueue(
      db,
      'boardsesh_ticks',
      'update',
      { uuid: 'one', twinUuids: ['twin'], quality: 2, qualityEdited: true },
      'update-one',
      {
        entityKey: 'one',
      },
    );
    await db.runAsync(pull, ['one', 5, 'twin', 5, 'unrelated', 4]);
    expect(await qualities()).toEqual([{ quality: 2 }, { quality: 2 }, { quality: 4 }]);
    await db.runAsync("DELETE FROM pending_mutations WHERE entity_key = 'one'");
    await db.runAsync(pull, ['one', 4, 'twin', 4, 'unrelated', 4]);
    expect(await qualities()).toEqual([{ quality: 4 }, { quality: 4 }, { quality: 4 }]);
  });

  it('only marks opinion coverage after a successful pull for the current account', async () => {
    expect(await markOpinionCoverage(db, false, () => true)).toBe(true);
    expect(await markOpinionCoverage(db, true, () => false)).toBe(false);
    expect(await markOpinionCoverage(db, true, () => true)).toBe(true);
    expect(await markOpinionCoverage(db, false, () => true)).toBe(true);
    expect(await markOpinionCoverage(db, false, () => true)).toBe(false);
  });

  it('keeps v16 JS readable on rollback and clears the cache when that JS removes the owner stamp', async () => {
    await writeLocalClimbOpinion(db, 'owner', { ...key, qualityEdited: true, quality: 4 }, after);
    await runMigrations(db);
    expect(await readSchemaCompatibility(db, 16)).toMatchObject({ status: 'compatible', storedVersion: 16 });
    expect(await db.getFirstAsync('SELECT quality FROM board_climb_ratings')).toEqual({ quality: 4 });
    await clearLocalUserId(db);
    expect(await db.getFirstAsync('SELECT quality FROM board_climb_ratings')).toBeNull();
  });
});
