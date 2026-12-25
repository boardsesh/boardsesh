import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';
import {
  clearClimbLaterFixtures,
  ctxFor,
  deleteTick,
  entries,
  listed,
  OWNER,
  PRIVATE_WALL,
  resetClimbLaterFixtures,
  save,
  setters,
  smartList,
  storedSaves,
  STRANGER,
  tick,
  WALL_CLIMB,
  WALL_LAYOUT,
} from './climb-later-fixtures';

// Integration tests (real DB) for what is on a climber's Climb later list
// (#6002) and who can see it, through the entries, the smart list and the
// setters query alike.

const BEFORE = '2026-03-03T09:59:59.000Z';
const SAVED = '2026-03-03T10:00:00.000Z';
const AFTER = '2026-03-03T10:00:01.000Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

/** The list through all three reads, which must agree. */
async function everyRead() {
  const [own, smart, named] = await Promise.all([listed(), smartList({ pageSize: 100 }), setters(OWNER)]);
  const uuids = smart.climbs.map((climb) => climb.uuid);
  expect(uuids).toEqual(own);
  expect(smart.totalCount).toBe(own.length);
  expect(smart.meta.climbCount).toBe(own.length);
  expect(named.reduce((total, setter) => total + setter.climbCount, 0)).toBe(own.length);
  return own;
}

describe('a send takes the climb off', () => {
  beforeEach(() => save({ climbUuid: 'cl-a', savedAt: SAVED }));

  it.each(['send', 'flash'] as const)('a %s after the save, at any angle, until it is deleted', async (status) => {
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a', climbedAt: AFTER, status, angle: 15 });
    expect(await everyRead()).toEqual([]);
    expect(await storedSaves()).toHaveLength(1);

    await deleteTick('cl-tick');
    expect(await everyRead()).toEqual(['cl-a']);
  });

  it('not a send before the save, or at its very moment', async () => {
    await tick({ uuid: 'cl-tick-1', climbUuid: 'cl-a', climbedAt: BEFORE });
    await tick({ uuid: 'cl-tick-2', climbUuid: 'cl-a', climbedAt: SAVED });
    expect(await everyRead()).toEqual(['cl-a']);
  });

  it('not an attempt, a send of another climb, or somebody else’s send', async () => {
    await tick({ uuid: 'cl-tick-1', climbUuid: 'cl-a', climbedAt: AFTER, status: 'attempt' });
    await tick({ uuid: 'cl-tick-2', climbUuid: 'cl-b', climbedAt: AFTER });
    await tick({ uuid: 'cl-tick-3', climbUuid: 'cl-a', climbedAt: AFTER, boardType: 'tension' });
    await tick({ uuid: 'cl-tick-4', climbUuid: 'cl-a', climbedAt: AFTER, userId: STRANGER });
    expect(await everyRead()).toEqual(['cl-a']);
  });

  it('comes back when it is saved again after the send', async () => {
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a', climbedAt: AFTER });
    await save({ climbUuid: 'cl-a', savedAt: '2026-03-04T10:00:00.000Z' });
    expect(await everyRead()).toEqual(['cl-a']);
  });
});

describe('a MoonBoard send imported at noon', () => {
  const NOON = '2026-03-03T12:00:00.000Z';
  const SAVED_AT_THREE = '2026-03-03T15:00:00.000Z';
  const IMPORTED_LATER = '2026-03-03T20:00:00.000Z';
  beforeEach(() => save({ climbUuid: 'cl-m', boardType: 'moonboard', savedAt: SAVED_AT_THREE }));

  const importTick = (override: Partial<Parameters<typeof tick>[0]> = {}) =>
    tick({
      uuid: 'cl-import',
      climbUuid: 'cl-m',
      boardType: 'moonboard',
      climbedAt: NOON,
      createdAt: IMPORTED_LATER,
      ...override,
    });

  it('takes off a climb saved the same afternoon', async () => {
    await importTick();
    expect(await everyRead()).toEqual([]);
  });

  it('takes it off when it was imported under a duplicate', async () => {
    await importTick({ climbUuid: 'cl-m-oldest' });
    expect(await everyRead()).toEqual([]);
  });

  it.each([
    ['imported before the save', { createdAt: '2026-03-03T14:00:00.000Z' }],
    ['from the day before', { climbedAt: '2026-03-02T12:00:00.000Z' }],
    ['with a real time, a second past noon', { climbedAt: '2026-03-03T12:00:01.000Z' }],
  ])('leaves it on for one %s', async (_label, override) => {
    await importTick(override);
    expect(await everyRead()).toEqual(['cl-m']);
  });

  it('is for MoonBoard only', async () => {
    await save({ climbUuid: 'cl-b', savedAt: SAVED_AT_THREE });
    await tick({ uuid: 'cl-noon', climbUuid: 'cl-b', climbedAt: NOON, createdAt: IMPORTED_LATER });
    expect(await everyRead()).toContain('cl-b');
  });
});

describe('duplicates of one climb', () => {
  it('shows one entry, the newest save’s', async () => {
    await save({ climbUuid: 'cl-a', angle: 40, savedAt: BEFORE });
    await save({ climbUuid: 'cl-a-old', angle: 25, isMirror: true, savedAt: SAVED });

    expect(await entries()).toEqual([
      { boardType: 'kilter', climbUuid: 'cl-a', angle: 25, isMirror: true, savedAt: SAVED },
    ]);
    expect(await everyRead()).toEqual(['cl-a']);
  });

  it('a send logged on either takes it off', async () => {
    await save({ climbUuid: 'cl-a', savedAt: SAVED });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a-old', climbedAt: AFTER });
    expect(await everyRead()).toEqual([]);

    await deleteTick('cl-tick');
    await save({ climbUuid: 'cl-a-old', savedAt: SAVED });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a', climbedAt: AFTER });
    expect(await everyRead()).toEqual([]);
  });
});

describe('a climb on somebody’s spray wall', () => {
  const setPublic = (isPublic: boolean) =>
    db.execute(sql`UPDATE user_boards SET is_public = ${isPublic} WHERE uuid = ${PRIVATE_WALL}`);

  it('is on the list only while the climber can see the wall, and keeps its save', async () => {
    await setPublic(true);
    await save({ climbUuid: WALL_CLIMB, boardType: 'spray', savedAt: SAVED });
    await save({ climbUuid: 'cl-a', savedAt: BEFORE });
    expect(await everyRead()).toEqual([WALL_CLIMB, 'cl-a']);

    await setPublic(false);
    expect(await everyRead()).toEqual(['cl-a']);
    expect(await setters(OWNER)).toEqual([{ username: 'alice', climbCount: 1 }]);
    expect(await storedSaves()).toHaveLength(2);

    await setPublic(true);
    expect(await everyRead()).toEqual([WALL_CLIMB, 'cl-a']);
  });

  it('stays on the wall owner’s own list, and drops when the wall is deleted', async () => {
    await save({ climbUuid: WALL_CLIMB, boardType: 'spray', savedAt: SAVED }, STRANGER);
    expect(await listed(STRANGER)).toEqual([WALL_CLIMB]);
    await db.execute(sql`UPDATE spray_walls SET deleted_at = now() WHERE layout_id = ${WALL_LAYOUT}`);
    expect(await listed(STRANGER)).toEqual([]);
  });
});

it('leaves out a climb that is no longer there, or was turned back into somebody’s draft', async () => {
  await save({ climbUuid: 'cl-a', savedAt: SAVED });
  await save({ climbUuid: 'cl-b', savedAt: SAVED });
  await db.execute(sql`DELETE FROM board_climbs WHERE uuid = 'cl-a'`);
  await db.execute(sql`UPDATE board_climbs SET is_draft = true, user_id = ${STRANGER} WHERE uuid = 'cl-b'`);
  expect(await everyRead()).toEqual([]);
});

describe('who can see it', () => {
  beforeEach(() => save({ climbUuid: 'cl-a', savedAt: SAVED }));

  it.each([
    ['a stranger', STRANGER],
    ['nobody signed in', null],
  ])('shows %s nothing, through the list, a view of it or its setters', async (_label, viewer) => {
    const empty = {
      meta: { type: 'CLIMB_LATER', userId: OWNER, userName: 'Climber', userAvatar: null, climbCount: 0 },
      climbs: [],
      totalCount: 0,
      hasMore: false,
    };
    expect(await smartList({}, viewer)).toEqual(empty);
    expect(await smartList({ view: { sortBy: 'position' } }, viewer)).toEqual(empty);
    expect(await setters(viewer)).toEqual([]);
    // A climber who does not exist reads the same.
    expect(await smartList({ userId: 'climb-later-nobody' }, viewer)).toEqual({
      ...empty,
      meta: { ...empty.meta, userId: 'climb-later-nobody' },
    });
    expect(await setters(viewer, 'climb-later-nobody')).toEqual([]);
  });

  it('gives each climber their own entries, and needs a sign-in', async () => {
    expect(await entries(STRANGER)).toEqual([]);
    await expect(entries(null)).rejects.toThrow(/Authentication required/);
    expect((await smartList()).meta).toMatchObject({ userName: `Name of ${OWNER}`, climbCount: 1 });
  });

  it('never appears in the counts an installed app reads', async () => {
    const counts = await playlistQueries.mySmartPlaylistCounts(null, undefined, ctxFor(OWNER));
    expect(counts.length).toBeGreaterThan(0);
    expect(counts.map((row) => row.type)).not.toContain('CLIMB_LATER');
  });
});

describe('the smart list', () => {
  beforeEach(async () => {
    await save({ climbUuid: 'cl-a', angle: 25, savedAt: '2026-03-01T10:00:00.120Z' });
    await save({ climbUuid: 'cl-b', angle: 50, savedAt: '2026-03-02T10:00:00.000Z' });
    await save({ climbUuid: 'cl-t', boardType: 'tension', angle: 30, savedAt: '2026-03-03T10:00:00.000Z' });
    for (const [boardType, climbUuid, angle, ascents] of [
      ['kilter', 'cl-a', 25, 1],
      ['kilter', 'cl-a', 40, 900],
      ['kilter', 'cl-b', 40, 900],
      ['tension', 'cl-t', 30, 1],
      ['tension', 'cl-t', 40, 900],
    ] as const) {
      await db.execute(sql`
        INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, ascensionist_count)
        VALUES (${boardType}, ${climbUuid}, ${angle}, ${angle / 2}, ${ascents})
      `);
    }
  });

  it('is newest save first, page by page', async () => {
    const first = await smartList({ pageSize: 2 });
    const second = await smartList({ pageSize: 2, page: 1 });
    expect(first.climbs.map((climb) => climb.uuid)).toEqual(['cl-t', 'cl-b']);
    expect(first).toMatchObject({ totalCount: 3, hasMore: true });
    expect(second.climbs.map((climb) => climb.uuid)).toEqual(['cl-a']);
    expect(second.hasMore).toBe(false);
  });

  it('shows each climb at the angle it was saved at, and the active board’s at its own', async () => {
    const angles = async (input: Parameters<typeof smartList>[0]) =>
      Object.fromEntries((await smartList(input)).climbs.map((climb) => [climb.uuid, climb.angle]));

    // cl-b has no stats at 50, so it falls back to its most climbed angle.
    expect(await angles({})).toEqual({ 'cl-a': 25, 'cl-b': 40, 'cl-t': 30 });
    expect(await angles({ activeBoardName: 'kilter', activeAngle: 40 })).toEqual({
      'cl-a': 40,
      'cl-b': 40,
      'cl-t': 30,
    });
  });

  it('takes a sort, a filter and a board like the logbook lists', async () => {
    const sorted = await smartList({ view: { sortBy: 'difficulty', sortOrder: 'asc' } });
    expect(sorted.climbs.map((climb) => climb.uuid)).toEqual(['cl-a', 'cl-t', 'cl-b']);
    const bySetter = await smartList({ view: { setter: ['carol'] } });
    expect(bySetter.climbs.map((climb) => climb.uuid)).toEqual(['cl-t']);
    expect(bySetter.meta.climbCount).toBe(3);
    const onKilter = await smartList({ boardName: 'kilter' });
    expect(onKilter.climbs.map((climb) => climb.uuid)).toEqual(['cl-b', 'cl-a']);
  });

  it('gives every saved time three decimals, so phones can compare them as text', async () => {
    expect((await entries()).map((entry) => entry.savedAt)).toEqual([
      '2026-03-03T10:00:00.000Z',
      '2026-03-02T10:00:00.000Z',
      '2026-03-01T10:00:00.120Z',
    ]);
  });
});
