import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSchemaCompatibility, runMigrations } from '../../db/migrations';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import {
  enqueue,
  markCompleted,
  markDeadLetter,
  discardDeadLetter,
  retryDeadLetter,
  peekPending,
} from '../../mutation-queue/queue';
import { writeSyncedClimbOpinion } from '../climb-opinions';
import { markTableCoverage } from '../optional-tables';
import { clearLocalUserId, stampLocalUserId } from '../local-user-owner';
import { buildMultiRowInsertSql } from '../pull-write';
import {
  advancePageCheckpoint,
  deleteCheckpoint,
  getCheckpoint,
  getCheckpointKey,
  setCheckpoint,
} from '../checkpoints';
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
  it.each([
    { change: 'grade change', oldGrade: 20, newGrade: 22, decision: after },
    { change: 'withdrawal', oldGrade: 20, newGrade: null, decision: after },
    { change: 'detach', oldGrade: 20, newGrade: null, decision: before },
    { change: 'reattach', oldGrade: null, newGrade: 20, decision: before },
  ])(
    'orders a $change by server revision whichever request finishes first',
    async ({ oldGrade, newGrade, decision }) => {
      const pull = buildMultiRowInsertSql('board_climb_ratings', TABLE_CONFIGS.board_climb_ratings.localColumns, 1);
      const oldVersion = '2026-11-05T01:20:31.1Z';
      const newVersion = '2026-11-05T01:20:31.100001Z';
      for (const angle of [40, 45]) {
        const page = (newer: boolean) =>
          db.runAsync(pull, [
            'owner',
            'kilter',
            'problem',
            angle,
            4,
            newer ? newGrade : oldGrade,
            before,
            newer ? decision : before,
            newer ? newVersion : oldVersion,
          ]);
        const mirror = (newer: boolean) =>
          writeSyncedClimbOpinion(db, 'owner', {
            ...key,
            angle,
            quality: 4,
            difficulty: newer ? newGrade : oldGrade,
            ratingUpdatedAt: before,
            difficultyUpdatedAt: newer ? decision : before,
            updatedAt: newer ? newVersion : oldVersion,
          });
        if (angle === 40) {
          await mirror(true);
          await page(false);
        } else {
          await page(true);
          await mirror(false);
        }
        expect(
          await db.getFirstAsync('SELECT difficulty, updated_at FROM board_climb_ratings WHERE angle = ?', [angle]),
        ).toEqual({
          difficulty: newGrade,
          updated_at: newVersion,
        });
      }
    },
  );

  it.each(['board_climb_ratings', 'boardsesh_ticks'])(
    'does not undo a %s rewind while fetching a page',
    async (table) => {
      const checkpoint = getCheckpointKey(table);
      const requested = { updatedAt: before, syncSeq: '3' };
      const next = { updatedAt: after, syncSeq: '7' };
      await setCheckpoint(db, checkpoint, requested);
      await deleteCheckpoint(db, checkpoint);
      await advancePageCheckpoint(db, checkpoint, next, requested);
      expect(await getCheckpoint(db, checkpoint)).toBeNull();
      await advancePageCheckpoint(db, checkpoint, requested);
      await advancePageCheckpoint(db, checkpoint, next, requested);
      expect(await getCheckpoint(db, checkpoint)).toEqual(next);
    },
  );

  it('preserves a pending withdrawal when a delayed pull also carries a newer grade', async () => {
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      { ...key, qualityEdited: true, quality: null, opinionAt: after },
      'tick',
    );
    const pullSql = buildMultiRowInsertSql('board_climb_ratings', TABLE_CONFIGS.board_climb_ratings.localColumns, 1);
    await db.runAsync(pullSql, ['owner', 'kilter', 'problem', 40, 3, 22, before, after, after]);
    expect(await db.getFirstAsync('SELECT * FROM local_climb_opinions')).toMatchObject({
      quality: null,
      difficulty: 22,
      rating_updated_at: after,
      difficulty_updated_at: after,
    });
    await markCompleted(db, (await peekPending(db))[0].id);
    expect(await db.getFirstAsync('SELECT quality, rating_updated_at FROM local_climb_opinions')).toEqual({
      quality: 3,
      rating_updated_at: before,
    });
  });

  it('protects both fields at the source of a pending last-tick move', async () => {
    await enqueue(db, 'boardsesh_ticks', 'update', { ...key, angle: 45, vacatedAngle: 40, opinionAt: after }, 'move');
    const pull = buildMultiRowInsertSql('board_climb_ratings', TABLE_CONFIGS.board_climb_ratings.localColumns, 1);
    await db.runAsync(pull, ['owner', 'kilter', 'problem', 40, 5, 22, before, before, before]);
    expect(await db.getFirstAsync('SELECT quality,difficulty FROM local_climb_opinions')).toEqual({
      quality: null,
      difficulty: null,
    });
  });

  it.each(['ack', 'discard'])('reveals a competing grade on %s without a second server delivery', async (path) => {
    await enqueue(
      db,
      'boardsesh_ticks',
      'update',
      { ...key, difficultyEdited: true, difficulty: 20, opinionAt: before },
      'edit',
    );
    const [edit] = await peekPending(db);
    const pull = buildMultiRowInsertSql('board_climb_ratings', TABLE_CONFIGS.board_climb_ratings.localColumns, 1);
    await db.runAsync(pull, ['owner', 'kilter', 'problem', 40, 5, 22, after, after, after]);
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      { ...key, qualityEdited: true, quality: null, opinionAt: after },
      'clear',
    );
    const visible = () => db.getFirstAsync('SELECT quality,difficulty FROM local_climb_opinions');
    expect(await visible()).toEqual({ quality: null, difficulty: 20 });
    expect(await db.getFirstAsync('SELECT quality,difficulty FROM board_climb_ratings')).toEqual({
      quality: 5,
      difficulty: 22,
    });
    if (path === 'ack') {
      await markCompleted(db, edit.id);
    } else {
      await markDeadLetter(db, edit.id, 'rejected');
      expect(await visible()).toEqual({ quality: null, difficulty: 22 });
      await retryDeadLetter(db, edit.id);
      expect(await visible()).toEqual({ quality: null, difficulty: 20 });
      await markDeadLetter(db, edit.id, 'rejected');
      await discardDeadLetter(db, edit.id);
    }
    expect(await visible()).toEqual({ quality: null, difficulty: 22 });
    await markCompleted(db, (await peekPending(db))[0].id);
    expect(await visible()).toEqual({ quality: 5, difficulty: 22 });
  });

  it('replays old keys once and preserves edits while refreshing a retired UUID', async () => {
    await db.execAsync(`DROP VIEW local_climb_opinions;
      INSERT INTO sync_meta (key,value) VALUES ('checkpoint:boardsesh_ticks','old'), ('checkpoint:board_climb_ratings','old');
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, difficulty)
        VALUES ('tick','owner','kilter','retired',40,20)`);
    await enqueue(
      db,
      'boardsesh_ticks',
      'update',
      { ...key, climbUuid: 'retired', difficultyEdited: true, difficulty: 20 },
      'edit',
      { entityKey: 'tick' },
    );
    await runMigrations(db);
    expect(await db.getAllAsync("SELECT key FROM sync_meta WHERE key LIKE 'checkpoint:%'")).toEqual([]);
    const pull = buildMultiRowInsertSql('boardsesh_ticks', ['uuid', 'climb_uuid', 'angle', 'difficulty'], 1);
    await db.runAsync(pull, ['tick', 'problem', 30, 17]);
    expect(await db.getFirstAsync('SELECT climb_uuid,angle,difficulty FROM boardsesh_ticks')).toEqual({
      climb_uuid: 'problem',
      angle: 40,
      difficulty: 20,
    });
    expect(await db.getFirstAsync('SELECT climb_uuid,angle,difficulty FROM local_climb_opinions')).toEqual({
      climb_uuid: 'problem',
      angle: 40,
      difficulty: 20,
    });
    await db.execAsync("INSERT INTO sync_meta (key,value) VALUES ('checkpoint:boardsesh_ticks','new')");
    await runMigrations(db);
    expect(await db.getFirstAsync("SELECT value FROM sync_meta WHERE key = 'checkpoint:boardsesh_ticks'")).toEqual({
      value: 'new',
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

  it('protects an ungraded first send and its twins across pulls only for a grade rejection', async () => {
    const pull = buildMultiRowInsertSql('boardsesh_ticks', ['uuid', 'status'], 2);
    const statuses = () => db.getAllAsync('SELECT status FROM boardsesh_ticks ORDER BY uuid');
    await db.runAsync(pull, ['one', 'send', 'twin', 'send']);
    await enqueue(
      db,
      'boardsesh_ticks',
      'update',
      { uuid: 'one', boardType: 'spray', status: 'send', twinUuids: ['twin'] },
      'update-one',
      { entityKey: 'one' },
    );
    const [update] = await peekPending(db);
    await markDeadLetter(db, update.id, 'SPRAY_CLIMB_GRADE_REQUIRED');
    await db.runAsync(pull, ['one', 'attempt', 'twin', 'attempt']);
    expect(await statuses()).toEqual([{ status: 'send' }, { status: 'send' }]);
    await markDeadLetter(db, update.id, 'another rejection');
    await db.runAsync(pull, ['one', 'attempt', 'twin', 'attempt']);
    expect(await statuses()).toEqual([{ status: 'attempt' }, { status: 'attempt' }]);
  });

  it('keeps a sibling’s canonical vote when an old alias edit thought the source was empty', async () => {
    await db.execAsync(`INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle)
      VALUES ('moved','owner','kilter','retired',45), ('sibling','owner','kilter','problem',40)`);
    await writeSyncedClimbOpinion(db, 'owner', {
      ...key,
      quality: 5,
      difficulty: 22,
      ratingUpdatedAt: before,
      difficultyUpdatedAt: before,
    });
    await enqueue(
      db,
      'boardsesh_ticks',
      'update',
      {
        ...key,
        uuid: 'moved',
        climbUuid: 'retired',
        angle: 45,
        vacatedAngle: 40,
        opinionAt: after,
        difficulty: 21,
        difficultyEdited: true,
      },
      'alias-move',
      { entityKey: 'moved' },
    );
    const pull = buildMultiRowInsertSql('boardsesh_ticks', ['uuid', 'climb_uuid', 'angle'], 1);
    await db.runAsync(pull, ['moved', 'problem', 40]);
    expect(
      await db.getAllAsync('SELECT climb_uuid,angle,quality,difficulty FROM local_climb_opinions ORDER BY angle'),
    ).toEqual([
      { climb_uuid: 'problem', angle: 40, quality: 5, difficulty: 22 },
      { climb_uuid: 'problem', angle: 45, quality: null, difficulty: 21 },
    ]);
  });

  it('only marks opinion coverage after a successful pull for the current account', async () => {
    expect(await markTableCoverage(db, 'board_climb_ratings', false, () => true)).toBe(true);
    expect(await markTableCoverage(db, 'board_climb_ratings', true, () => false)).toBe(false);
    expect(await markTableCoverage(db, 'board_climb_ratings', true, () => true)).toBe(true);
    expect(await markTableCoverage(db, 'board_climb_ratings', false, () => true)).toBe(true);
    expect(await markTableCoverage(db, 'board_climb_ratings', false, () => true)).toBe(false);
  });

  it('keeps v16 JS readable on rollback and clears the cache when that JS removes the owner stamp', async () => {
    await writeSyncedClimbOpinion(db, 'owner', {
      ...key,
      quality: 4,
      difficulty: null,
      ratingUpdatedAt: after,
      difficultyUpdatedAt: null,
    });
    await runMigrations(db);
    expect(await readSchemaCompatibility(db, 16)).toMatchObject({ status: 'compatible', storedVersion: 16 });
    expect(await db.getFirstAsync('SELECT quality FROM board_climb_ratings')).toEqual({ quality: 4 });
    await clearLocalUserId(db);
    expect(await db.getFirstAsync('SELECT quality FROM board_climb_ratings')).toBeNull();
  });
});
