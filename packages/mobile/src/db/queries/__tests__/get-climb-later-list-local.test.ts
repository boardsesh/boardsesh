import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GetSmartPlaylistInput } from '@boardsesh/graphql/operations/playlists';
import { markUserDataComplete, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { getClimbLaterListLocal, getClimbLaterSettersLocal, getSavedClimbsLocal } from '../get-climb-later-list-local';

let db: TestSqliteDb;

const savedAt = (hour: number) => `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`;

async function save(climbUuid: string, hour: number, { boardType = 'kilter', angle = 40 } = {}) {
  await db.runAsync(
    `INSERT INTO user_favorites (board_name, climb_uuid, angle, created_at, updated_at, user_id)
     VALUES (?, ?, ?, ?, ?, 'viewer')`,
    [boardType, climbUuid, angle, savedAt(hour), savedAt(hour)],
  );
}

type Climb = { boardType?: string; layoutId?: number; setter?: string; isDraft?: number; grades?: [number, number][] };
async function onPhone(uuid: string, { boardType = 'kilter', layoutId = 1, setter, isDraft = 0, grades }: Climb = {}) {
  await db.runAsync(
    `INSERT INTO board_climbs (uuid, board_type, layout_id, name, setter_username, user_id, is_draft, is_listed, is_hidden,
       retired_by_reset, frames, frames_count, compatible_size_ids)
     VALUES (?, ?, ?, ?, ?, 'setter', ?, 1, 0, 0, 'p1r12', 1, '[5]')`,
    [uuid, boardType, layoutId, uuid, setter ?? 'setter', isDraft],
  );
  for (const [angle, difficulty] of grades ?? [[40, 18]]) {
    await db.runAsync(
      `INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, difficulty_average, ascensionist_count, quality_average)
       VALUES (?, ?, ?, ?, ?, 10, 3)`,
      [boardType, uuid, angle, difficulty, difficulty],
    );
  }
}

const read = (input: Partial<GetSmartPlaylistInput> = {}, viewerId = 'viewer') =>
  getClimbLaterListLocal(db, { type: 'CLIMB_LATER', userId: 'viewer', ...input }, viewerId);
const uuids = async (input: Partial<GetSmartPlaylistInput> = {}) =>
  (await read(input))?.smartPlaylist.climbs.map(({ uuid }) => uuid);
const ACTIVE_KILTER = { activeBoardName: 'kilter', activeLayoutId: 1, activeSizeId: 5, activeSetIds: '1' };

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  await markUserDataComplete(db);
});
afterEach(() => db.close());

it('pages every board’s climbs, the last one saved first', async () => {
  for (const [index, uuid] of ['one', 'two', 'three'].entries()) {
    await onPhone(uuid, { boardType: uuid === 'two' ? 'tension' : 'kilter' });
    await save(uuid, index + 1, { boardType: uuid === 'two' ? 'tension' : 'kilter' });
  }
  const first = await read({ pageSize: 2 });
  expect(first?.smartPlaylist).toMatchObject({ totalCount: 3, hasMore: true, meta: { climbCount: 3 } });
  expect(first?.smartPlaylist.climbs.map(({ uuid, boardType }) => [uuid, boardType])).toEqual([
    ['three', 'kilter'],
    ['two', 'tension'],
  ]);
  expect(await uuids({ pageSize: 2, page: 1 })).toEqual(['one']);
});

it('lists the climbs it has and counts those on boards that are not downloaded', async () => {
  await onPhone('here');
  await save('here', 1);
  await save('elsewhere', 2, { boardType: 'tension' });
  // Another board's climb with the same uuid is not this one.
  await onPhone('same-uuid', { boardType: 'moonboard' });
  await save('same-uuid', 3);
  expect((await read())?.smartPlaylist).toMatchObject({ totalCount: 1, notOnPhoneCount: 2 });
  expect(await uuids()).toEqual(['here']);
  // Said once, not per page.
  expect((await read({ page: 1 }))?.smartPlaylist.notOnPhoneCount).toBe(0);
});

it('grades a climb at the wall’s angle on the active board type, else at the angle it was saved at', async () => {
  const grades: [number, number][] = [
    [20, 12],
    [40, 24],
  ];
  await onPhone('ours', { grades });
  await onPhone('theirs', { boardType: 'tension', grades });
  await save('ours', 1, { angle: 20 });
  await save('theirs', 2, { boardType: 'tension', angle: 20 });
  const angles = async (input: Partial<GetSmartPlaylistInput>) =>
    (await read(input))?.smartPlaylist.climbs.map(({ uuid, angle }) => [uuid, angle]);
  expect(await angles({ ...ACTIVE_KILTER, activeAngle: 40 })).toEqual([
    ['theirs', 20],
    ['ours', 40],
  ]);
  expect(await angles({})).toEqual([
    ['theirs', 20],
    ['ours', 20],
  ]);
});

it('narrows to the active board, and says how many there were without the filter', async () => {
  await onPhone('fits');
  await onPhone('other-layout', { layoutId: 8 });
  await onPhone('other-board', { boardType: 'tension' });
  await save('fits', 1);
  await save('other-layout', 2);
  await save('other-board', 3, { boardType: 'tension' });
  const view = { onlyActiveBoard: true };
  const fitting = await read({ ...ACTIVE_KILTER, activeAngle: 40, view });
  expect(fitting?.smartPlaylist).toMatchObject({ totalCount: 1, unfilteredCount: 3 });
  expect(await uuids({ boardName: 'tension' })).toEqual(['other-board']);
});

it('keeps sent climbs in their place and leaves out somebody else’s draft', async () => {
  for (const [index, uuid] of ['open', 'sent', 'newest'].entries()) {
    await onPhone(uuid);
    await save(uuid, index + 1);
  }
  await onPhone('draft', { isDraft: 1 });
  await save('draft', 4);
  await db.runAsync(
    `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at)
     VALUES ('tick', 'viewer', 'kilter', 'sent', 40, 'send', ?)`,
    [savedAt(5)],
  );
  expect(await uuids()).toEqual(['newest', 'sent', 'open']);
});

it('shows a climb saved under two uuids once', async () => {
  await onPhone('canonical');
  await save('canonical', 1);
  await save('canonical-copy', 2);
  await db.runAsync("UPDATE user_favorites SET canonical_climb_uuid = 'canonical'");
  expect(await uuids()).toEqual(['canonical']);
});

it('reads the climbs of the saves it is handed, as the list shows them, for this climber only', async () => {
  const grades: [number, number][] = [
    [20, 12],
    [40, 24],
  ];
  await onPhone('ours', { grades });
  await onPhone('theirs', { boardType: 'tension', grades });
  const saves = ['theirs', 'elsewhere', 'copy'].map((climbUuid, index) => ({
    boardType: climbUuid === 'theirs' ? 'tension' : 'kilter',
    climbUuid,
    ...(climbUuid === 'copy' ? { canonicalUuid: 'ours' } : {}),
    angle: 20,
    isMirror: false,
    savedAt: savedAt(9 - index),
  }));
  const climbs = await getSavedClimbsLocal(db, saves, { ...ACTIVE_KILTER, activeAngle: 40 }, 'viewer');
  expect(climbs?.map(({ uuid, angle }) => [uuid, angle])).toEqual([
    ['theirs', 20],
    ['ours', 40],
  ]);
  expect((await getSavedClimbsLocal(db, saves, undefined, 'viewer'))?.map(({ angle }) => angle)).toEqual([20, 20]);
  expect(await getSavedClimbsLocal(db, saves, undefined, 'stranger')).toBeNull();
});

it('reads the setters for the filter sheet', async () => {
  await onPhone('one', { setter: 'Alba' });
  await onPhone('two', { setter: 'Alba' });
  await onPhone('three', { setter: 'Bert' });
  await onPhone('not-saved', { setter: 'Cleo' });
  for (const uuid of ['one', 'two', 'three']) {
    await save(uuid, 1);
  }
  const setters = await getClimbLaterSettersLocal(db, { smartType: 'CLIMB_LATER' }, 'viewer');
  expect(setters?.playlistSetters).toEqual([
    { username: 'Alba', climbCount: 2 },
    { username: 'Bert', climbCount: 1 },
  ]);
});

it('answers to its old name too, with the same climbs', async () => {
  await onPhone('one');
  await save('one', 1);
  const later = await read();
  const liked = await read({ type: 'LIKED_CLIMBS' });
  expect(liked?.smartPlaylist).toEqual({
    ...later?.smartPlaylist,
    meta: { ...later?.smartPlaylist.meta, type: 'LIKED_CLIMBS' },
  });
  expect((await getClimbLaterSettersLocal(db, { smartType: 'LIKED_CLIMBS' }, 'viewer'))?.playlistSetters).toHaveLength(
    1,
  );
});

describe('leaves the answer to the server', () => {
  beforeEach(async () => {
    await onPhone('one');
    await save('one', 1);
  });

  it('for somebody else’s list, and for another account on this phone', async () => {
    expect(await read()).not.toBeNull();
    expect(await read({ userId: 'stranger' })).toBeNull();
    expect(await read({}, 'stranger')).toBeNull();
    expect(await getClimbLaterSettersLocal(db, { smartType: 'CLIMB_LATER', userId: 'stranger' }, 'viewer')).toBeNull();
  });

  it('for another smart list, and until the saves are on the phone', async () => {
    expect(await read({ type: 'FIVE_STARS' })).toBeNull();
    await db.runAsync("DELETE FROM sync_meta WHERE key LIKE 'checkpoint:%'");
    expect(await read()).toBeNull();
  });
});
