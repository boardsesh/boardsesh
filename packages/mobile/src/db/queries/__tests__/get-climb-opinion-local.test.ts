import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  enqueue,
  markUserDataComplete,
  runMigrations,
  stampLocalUserId,
  writeSyncedClimbOpinion,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { mergeOpinions, readClimbOpinionLocal, readClimbOpinionState } from '../get-climb-opinion-local';
import { getClimbLocal } from '../get-climb-local';
import { getTicksLocal } from '../get-ticks-local';
import { countClimbsLocal, searchClimbsLocal } from '../search-climbs-local';

let db: TestSqliteDb;
const key = { boardType: 'kilter', climbUuid: 'problem', angle: 40 };
const first = '2026-01-02T00:00:00Z';
const next = '2026-01-03T00:00:00Z';
const previous = { ...key, quality: 4, difficulty: 22, ratingUpdatedAt: first, difficultyUpdatedAt: first };

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
  await markUserDataComplete(db);
  await writeSyncedClimbOpinion(db, 'owner', previous);
});
afterEach(() => db.close());

describe('local vote', () => {
  it('keeps a pending stars-only opinion partial until the first complete pull', async () => {
    const other = { ...key, angle: 45 };
    await db.execAsync(`INSERT INTO boardsesh_ticks
      (uuid, board_type, climb_uuid, user_id, angle, is_mirror, status, quality, difficulty, climbed_at)
      VALUES ('pending', 'kilter', 'problem', 'owner', 45, 0, 'attempt', 3, 22, '2026-02-01T00:00:00Z');`);
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      { ...other, quality: 3, qualityEdited: true, opinionAt: next },
      'pending',
    );
    const partial = { partial: true, quality: 3, difficulty: null, difficultyUpdatedAt: null };
    const readTick = async () => (await getTicksLocal(db, { boardType: 'kilter' }, 'owner'))?.ticks[0]?.currentOpinion;
    expect(await readClimbOpinionLocal(db, 'owner', other)).toMatchObject(partial);
    expect(await readTick()).toMatchObject(partial);
    await db.execAsync("INSERT INTO sync_meta (key, value) VALUES ('checkpoint:climb-opinions-mode','read')");
    expect(await readClimbOpinionLocal(db, 'owner', other)).not.toHaveProperty('partial');
    expect(await readTick()).not.toHaveProperty('partial');
  });

  it('applies pending moves in order and respects an explicit read rollback', async () => {
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      { ...key, quality: 4, difficulty: 22, qualityEdited: true, difficultyEdited: true, opinionAt: first },
      'created',
    );
    await enqueue(db, 'boardsesh_ticks', 'update', { ...key, angle: 45, vacatedAngle: 40, opinionAt: next }, 'moved');
    expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({
      quality: null,
      difficulty: null,
      ratingUpdatedAt: next,
      difficultyUpdatedAt: next,
    });
    await db.execAsync("INSERT OR REPLACE INTO sync_meta (key,value) VALUES ('checkpoint:climb-opinions-mode','off')");
    expect(await readClimbOpinionLocal(db, 'owner', key)).toBeNull();
  });

  it('keeps owner, board and angle independent', async () => {
    expect(await readClimbOpinionLocal(db, 'owner', key)).toEqual(previous);
    expect(await readClimbOpinionLocal(db, 'other', key)).toBeNull();
    expect(await readClimbOpinionLocal(db, 'owner', { ...key, angle: 30 })).toBeNull();
    expect(await readClimbOpinionLocal(db, 'owner', { ...key, boardType: 'tension' })).toBeNull();
  });

  it('honours an outbox-only withdrawal even if the raw tick has a prefilled grade', async () => {
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      {
        ...key,
        qualityEdited: true,
        quality: null,
        difficultyEdited: false,
        difficulty: 20,
        opinionAt: next,
      },
      'new-tick',
    );
    const pending = await readClimbOpinionLocal(db, 'owner', key);
    expect(pending).toEqual({ ...previous, quality: null, ratingUpdatedAt: next });
    const state = await readClimbOpinionState(db, 'owner', key);
    expect(
      mergeOpinions(state?.pending ?? null, { ...previous, difficulty: 26, difficultyUpdatedAt: next }),
    ).toMatchObject({
      quality: null,
      difficulty: 26,
    });
  });

  it('falls back to the public grade in downloaded search, counts and sorting after a withdrawal', async () => {
    await db.execAsync(`INSERT INTO sync_meta (key,value) VALUES ('checkpoint:climb-opinions-mode','read');
      INSERT INTO boardsesh_ticks
        (uuid, board_type, climb_uuid, user_id, angle, is_mirror, status, quality, difficulty, climbed_at)
      VALUES ('attempt', 'kilter', 'problem', 'owner', 40, 0, 'attempt', 1, 17, '2026-01-01T00:00:00Z');
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed, is_draft, frames_count, compatible_size_ids)
      VALUES ('problem', 'kilter', 1, 'Problem', 1, 0, 1, '[5]'), ('other', 'kilter', 1, 'Other', 1, 0, 1, '[5]');
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, ascensionist_count)
      VALUES ('kilter', 'problem', 40, 18, 0), ('kilter', 'other', 40, 19, 1);`);
    const search = {
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 5,
      setIds: '',
      angle: 40,
      page: 0,
      pageSize: 20,
      sortBy: 'difficulty',
      sortOrder: 'desc',
      useMyGrades: true,
    } as ClimbSearchInput;
    const order = async () => (await searchClimbsLocal(db, search)).climbs.map((climb) => climb.uuid);
    expect(await order()).toEqual(['problem', 'other']);
    await enqueue(db, 'boardsesh_ticks', 'update', { ...key, difficultyEdited: true, opinionAt: next }, 'grade');
    expect(await order()).toEqual(['other', 'problem']);
    const filter = { ...search, minGrade: 18, maxGrade: 18, onlyRatedByMe: true, minUserRating: 4 };
    expect(await countClimbsLocal(db, filter)).toBe(1);
    expect((await searchClimbsLocal(db, filter)).climbs).toMatchObject([{ uuid: 'problem', myDifficulty: null }]);
    await enqueue(db, 'boardsesh_ticks', 'update', { ...key, qualityEdited: true, opinionAt: next }, 'stars');
    expect(await countClimbsLocal(db, { ...filter, minUserRating: 1 })).toBe(0);
    expect(await countClimbsLocal(db, { ...filter, onlyRatedByMe: false })).toBe(1);
  });

  it('keeps historical tick values while filtering on a newer decision, including a clear', async () => {
    await db.execAsync(`INSERT INTO boardsesh_ticks
      (uuid, board_type, climb_uuid, user_id, angle, is_mirror, status, quality, difficulty, climbed_at)
      VALUES ('send', 'kilter', 'problem', 'owner', 40, 1, 'send', 1, 17, '2026-02-01T00:00:00Z');
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed, is_draft, frames_count, compatible_size_ids)
      VALUES ('problem', 'kilter', 1, 'Problem', 1, 0, 1, '[5]');
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, ascensionist_count)
      VALUES ('kilter', 'problem', 40, 18, 1);`);
    const ticks = await getTicksLocal(db, { boardType: 'kilter' }, 'owner');
    expect(ticks?.ticks[0]).toMatchObject({ quality: 1, difficulty: 17, currentOpinion: previous });
    const search = {
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 5,
      setIds: '',
      angle: 40,
      page: 0,
      pageSize: 20,
      sortBy: 'ascents',
      sortOrder: 'desc',
      useMyGrades: true,
      onlyRatedByMe: true,
      minUserRating: 4,
    } as ClimbSearchInput;
    expect((await searchClimbsLocal(db, search)).climbs[0]).toMatchObject({ myDifficulty: 22 });
    await writeSyncedClimbOpinion(db, 'owner', {
      ...key,
      quality: null,
      difficulty: null,
      ratingUpdatedAt: next,
      difficultyUpdatedAt: next,
    });
    expect((await searchClimbsLocal(db, search)).climbs).toHaveLength(0);
    expect((await searchClimbsLocal(db, { ...search, onlyRatedByMe: false })).climbs[0]).toMatchObject({
      myDifficulty: null,
    });

    // No vote at all (e.g. a tick moved to this angle) also has no clock.
    await db.execAsync(`DELETE FROM board_climb_ratings;
      INSERT INTO sync_meta (key, value) VALUES ('checkpoint:climb-opinions-mode', 'read');`);
    const rated = { ...search, minUserRating: 1 };
    expect((await searchClimbsLocal(db, rated)).climbs).toHaveLength(0);
    expect((await searchClimbsLocal(db, { ...rated, onlyRatedByMe: false })).climbs[0]).toMatchObject({
      myDifficulty: null,
    });
    const empty = await getTicksLocal(db, { boardType: 'kilter' }, 'owner');
    expect(empty?.ticks[0]?.currentOpinion).toMatchObject({
      quality: null,
      difficulty: null,
      difficultyUpdatedAt: null,
    });
    await db.execAsync("UPDATE sync_meta SET value = 'off' WHERE key = 'checkpoint:climb-opinions-mode'");
    expect((await searchClimbsLocal(db, rated)).climbs[0]).toMatchObject({ myDifficulty: 17 });
  });
});

it('keeps the exact-angle spray send after restart for search, project filters and detail', async () => {
  await db.execAsync(`INSERT INTO board_climbs(uuid,board_type,layout_id,name,is_listed,is_draft,compatible_size_ids)
    VALUES ('project','spray',7,'Project',1,0,'[7]');
    INSERT INTO board_climb_stats(board_type,climb_uuid,angle,ascensionist_count)
    VALUES ('spray','project',40,0),('spray','project',45,0);
    INSERT INTO boardsesh_ticks(uuid,board_type,climb_uuid,user_id,angle,status,climbed_at,difficulty)
    VALUES ('first','spray','project','owner',40,'flash','2026-01-01',NULL),
      ('repeat','spray','project','owner',40,'send','2026-01-02',22),
      ('try','spray','project','owner',45,'attempt','2026-01-03',20),
      ('foreign','spray','project','other',45,'send','2026-01-01',23);`);
  await runMigrations(db);
  const input = {
    boardName: 'spray',
    layoutId: 7,
    angle: 40,
    sizeId: 7,
    setIds: '',
    page: 0,
    pageSize: 20,
    sortOrder: 'desc',
    sortBy: 'ascents',
  } as ClimbSearchInput;
  const detail = (angle: number) =>
    getClimbLocal(db, { boardName: 'spray', layoutId: 7, angle, climbUuid: 'project', viewerId: 'owner' });
  expect((await searchClimbsLocal(db, input)).climbs[0]?.ascensionist_count).toBe(1);
  expect(await countClimbsLocal(db, { ...input, projectsOnly: true })).toBe(0);
  expect(await countClimbsLocal(db, { ...input, projectsOnly: true, angle: 45 })).toBe(1);
  expect(await detail(40)).toMatchObject({ ascensionist_count: 1 });
  expect(await detail(45)).toMatchObject({ ascensionist_count: 0 });

  const confirmed = await detail(40);
  expect(confirmed?.difficulty).toBeTruthy();
  await enqueue(db, 'boardsesh_ticks', 'create', { uuid: 'first' }, 'first');
  const update = {
    uuid: 'repeat',
    previousAngle: 40,
    previousStatus: 'send',
    status: 'send',
    angle: 40,
    boardUuid: 'wrong',
  };
  await enqueue(db, 'boardsesh_ticks', 'update', update, 'edit', { entityKey: 'repeat' });
  await db.execAsync("UPDATE pending_mutations SET status='dead_letter', last_error='TICK_BOARD_UNAVAILABLE'");
  await runMigrations(db);
  const expected = { ascensionist_count: 1, difficulty: confirmed?.difficulty };
  expect(await detail(40)).toMatchObject(expected);
  expect((await searchClimbsLocal(db, input)).climbs[0]).toMatchObject(expected);
  expect(await countClimbsLocal(db, { ...input, projectsOnly: true })).toBe(0);
  for (const prior of [{ previousStatus: 'flash' }, { previousStatus: undefined, comment: 'Old note' }]) {
    await db.runAsync("UPDATE pending_mutations SET payload=? WHERE idempotency_key='edit'", [
      JSON.stringify({ ...update, ...prior }),
    ]);
    expect(await detail(40)).toMatchObject(expected);
  }
  for (const prior of [{ previousStatus: 'attempt' }, { previousAngle: 45 }]) {
    await db.runAsync("UPDATE pending_mutations SET payload=? WHERE idempotency_key='edit'", [
      JSON.stringify({ ...update, ...prior }),
    ]);
    expect(await detail(40)).toMatchObject({ ascensionist_count: 0 });
  }
  // A pull restored the confirmed 40° tick after rejecting the move. The
  // queued 30° note never reached the server and cannot invalidate that send.
  await db.runAsync("UPDATE pending_mutations SET payload=? WHERE idempotency_key='edit'", [
    JSON.stringify({ ...update, angle: 30 }),
  ]);
  await enqueue(
    db,
    'boardsesh_ticks',
    'update',
    { ...update, previousAngle: 30, angle: 30, comment: 'Parked' },
    'child',
    {
      entityKey: 'repeat',
      dependsOnKey: 'edit',
    },
  );
  await runMigrations(db);
  expect(await db.getFirstAsync("SELECT last_error FROM pending_mutations WHERE idempotency_key='child'")).toEqual({
    last_error: 'BLOCKED_TICK_EDIT',
  });
  expect(await detail(40)).toMatchObject(expected);
  await db.execAsync('DELETE FROM pending_mutations');

  // Both an ungraded first send and an attempted conversion can be retained
  // for correction. Neither is evidence of a successful first ascent.
  await enqueue(db, 'boardsesh_ticks', 'create', { uuid: 'first' }, 'first');
  await enqueue(db, 'boardsesh_ticks', 'update', { uuid: 'repeat' }, 'edit', { entityKey: 'repeat' });
  expect(await detail(40)).toMatchObject({ ascensionist_count: 1 });
  await db.execAsync("UPDATE pending_mutations SET status='dead_letter', last_error='SPRAY_CLIMB_GRADE_REQUIRED'");
  await runMigrations(db);
  expect(await detail(40)).toMatchObject({ ascensionist_count: 0 });
  expect(await countClimbsLocal(db, { ...input, projectsOnly: true })).toBe(1);
  expect((await searchClimbsLocal(db, input)).climbs[0]?.ascensionist_count).toBe(0);
});
