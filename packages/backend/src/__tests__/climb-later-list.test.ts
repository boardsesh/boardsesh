import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { favoriteMutations } from '../graphql/resolvers/favorites/mutations';
import { favoriteQueries } from '../graphql/resolvers/favorites/queries';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';
import {
  clearClimbLaterFixtures,
  ctxFor,
  deleteTick,
  entries,
  heart,
  listed,
  OWNER,
  PRIVATE_WALL,
  resetClimbLaterFixtures,
  save,
  setters,
  smartList,
  storedFavorites,
  STRANGER,
  tick,
  WALL_CLIMB,
  WALL_LAYOUT,
} from './climb-later-fixtures';

// Integration tests (real DB) for what is on a climber's Climb later list
// (#6002) and who can see it, through the entries, the smart list, its old name
// LIKED_CLIMBS and the setters query alike.

const MONDAY = '2026-03-02T10:00:00.000Z';
const TUESDAY = '2026-03-03T10:00:00.000Z';
const WEDNESDAY = '2026-03-04T10:00:00.000Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

/** The list through every read, which must agree while no climb is saved only through a duplicate. */
async function everyRead() {
  const [own, smart, liked, named, cards] = await Promise.all([
    listed(),
    smartList({ pageSize: 100 }),
    smartList({ pageSize: 100, type: 'LIKED_CLIMBS' }),
    setters(OWNER),
    playlistQueries.mySmartPlaylistCounts(null, undefined, ctxFor(OWNER)),
  ]);
  expect(smart.climbs.map((climb) => climb.uuid)).toEqual(own);
  expect(smart.totalCount).toBe(own.length);
  expect(smart.meta.climbCount).toBe(own.length);
  expect({ ...liked, meta: { ...liked.meta, type: 'CLIMB_LATER' } }).toEqual(smart);
  expect(named.reduce((total, setter) => total + setter.climbCount, 0)).toBe(own.length);
  expect(cards).toContainEqual({ type: 'LIKED_CLIMBS', count: own.length });
  return own;
}

const sent = async () => (await entries()).filter((entry) => entry.isSent).map((entry) => entry.climbUuid);

describe('a sent climb', () => {
  beforeEach(async () => {
    await heart({ climbUuid: 'cl-a', at: TUESDAY });
    await heart({ climbUuid: 'cl-b', at: MONDAY });
  });

  it.each([
    ['a send after it was saved', { climbedAt: WEDNESDAY }],
    ['a flash, at another angle', { climbedAt: WEDNESDAY, status: 'flash', angle: 15 }],
    ['a send from long before it was saved', { climbedAt: '2019-01-01T00:00:00.000Z' }],
    ['a send logged on a duplicate', { climbedAt: WEDNESDAY, climbUuid: 'cl-a-old' }],
  ] as const)('stays in its place and is marked, for %s', async (_label, logged) => {
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a', ...logged });
    expect(await everyRead()).toEqual(['cl-a', 'cl-b']);
    expect(await sent()).toEqual(['cl-a']);

    await deleteTick('cl-tick');
    expect(await sent()).toEqual([]);
  });

  it('is not one with only attempts, or that somebody else sent, or whose uuid was sent on another board', async () => {
    await tick({ uuid: 'cl-tick-1', climbUuid: 'cl-a', climbedAt: WEDNESDAY, status: 'attempt' });
    await tick({ uuid: 'cl-tick-2', climbUuid: 'cl-a', climbedAt: WEDNESDAY, userId: STRANGER });
    await tick({ uuid: 'cl-tick-3', climbUuid: 'cl-a', climbedAt: WEDNESDAY, boardType: 'tension' });
    expect(await sent()).toEqual([]);
  });

  it('is found through a MoonBoard chain of duplicates', async () => {
    await heart({ climbUuid: 'cl-m-old', boardType: 'moonboard', at: WEDNESDAY });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-m-oldest', boardType: 'moonboard', climbedAt: MONDAY });
    expect(await sent()).toEqual(['cl-m']);
  });
});

describe('one climb hearted more than once', () => {
  it('is one entry, with the time and angle of the newest heart', async () => {
    // Three angles from before favourites were one per climb, and a duplicate.
    await heart({ climbUuid: 'cl-a', angle: 40, at: MONDAY });
    await heart({ climbUuid: 'cl-a', angle: 25, at: WEDNESDAY });
    await heart({ climbUuid: 'cl-a-old', angle: 30, at: TUESDAY });
    await heart({ climbUuid: 'cl-b', at: TUESDAY });

    expect(await entries()).toEqual([
      {
        boardType: 'kilter',
        climbUuid: 'cl-a',
        angle: 25,
        isMirror: false,
        savedAt: WEDNESDAY,
        isSent: false,
        savedUuids: ['cl-a', 'cl-a-old'],
      },
      {
        boardType: 'kilter',
        climbUuid: 'cl-b',
        angle: null,
        isMirror: false,
        savedAt: TUESDAY,
        isSent: false,
        savedUuids: ['cl-b'],
      },
    ]);
    expect(await everyRead()).toEqual(['cl-a', 'cl-b']);
  });

  it('takes the larger angle, then no angle, when two hearts share a time', async () => {
    await heart({ climbUuid: 'cl-a', angle: 0, at: MONDAY });
    await heart({ climbUuid: 'cl-a', angle: 25, at: MONDAY });
    await heart({ climbUuid: 'cl-a', angle: 40, at: MONDAY });
    expect((await entries())[0]?.angle).toBe(40);
  });
});

describe('a climb on somebody’s spray wall', () => {
  const setPublic = (isPublic: boolean) =>
    db.execute(sql`UPDATE user_boards SET is_public = ${isPublic} WHERE uuid = ${PRIVATE_WALL}`);

  it('is on the list only while the climber can see the wall, and keeps its favourite', async () => {
    await setPublic(true);
    await heart({ climbUuid: WALL_CLIMB, boardType: 'spray', at: TUESDAY });
    await heart({ climbUuid: 'cl-a', at: MONDAY });
    expect(await everyRead()).toEqual([WALL_CLIMB, 'cl-a']);

    await setPublic(false);
    expect(await everyRead()).toEqual(['cl-a']);
    expect(await setters(OWNER)).toEqual([{ username: 'alice', climbCount: 1 }]);
    expect(await storedFavorites()).toHaveLength(2);

    await setPublic(true);
    expect(await everyRead()).toEqual([WALL_CLIMB, 'cl-a']);
  });

  it('stays on the wall owner’s own list, and drops when the wall is deleted', async () => {
    await save({ climbUuid: WALL_CLIMB, boardType: 'spray' }, STRANGER);
    expect(await listed(STRANGER)).toEqual([WALL_CLIMB]);
    await db.execute(sql`UPDATE spray_walls SET deleted_at = now() WHERE layout_id = ${WALL_LAYOUT}`);
    expect(await listed(STRANGER)).toEqual([]);
  });
});

it('leaves out a climb that is no longer there, or was turned back into somebody’s draft', async () => {
  await heart({ climbUuid: 'cl-a', at: MONDAY });
  await heart({ climbUuid: 'cl-b', at: MONDAY });
  await db.execute(sql`DELETE FROM board_climbs WHERE uuid = 'cl-a'`);
  await db.execute(sql`UPDATE board_climbs SET is_draft = true, user_id = ${STRANGER} WHERE uuid = 'cl-b'`);
  expect(await everyRead()).toEqual([]);
});

describe('LIKED_CLIMBS, on a store app', () => {
  // Up to 2.9.1 the heart of a row is looked up by the row's own uuid.
  const liked = async () => (await smartList({ type: 'LIKED_CLIMBS' })).climbs.map((climb) => climb.uuid);
  const hearts = (climbUuids: string[]) => favoriteQueries.favorites(undefined, { climbUuids }, ctxFor(OWNER));
  const tapHeart = (climbUuid: string) =>
    favoriteMutations.toggleFavorite(undefined, { input: { climbUuid } }, ctxFor(OWNER));
  const counted = async () =>
    (await playlistQueries.mySmartPlaylistCounts(null, undefined, ctxFor(OWNER))).find(
      ({ type }) => type === 'LIKED_CLIMBS',
    )?.count;

  it('names a climb hearted through a duplicate by that duplicate, so its heart is full and one tap takes it off', async () => {
    await heart({ climbUuid: 'cl-m-old', boardType: 'moonboard', at: TUESDAY });
    await heart({ climbUuid: 'cl-a', at: MONDAY });
    expect(await listed()).toEqual(['cl-m', 'cl-a']);

    const rows = await liked();
    expect(rows).toEqual(['cl-m-old', 'cl-a']);
    expect((await hearts(rows)).sort()).toEqual([...rows].sort());
    expect(await setters(OWNER, OWNER, 'LIKED_CLIMBS')).toEqual(await setters(OWNER));

    expect(await tapHeart(rows[0])).toEqual({ favorited: false });
    expect(await liked()).toEqual(['cl-a']);
    expect(await storedFavorites()).toEqual(['kilter:cl-a:0']);
  });

  it('shows a climb hearted as itself and through a duplicate once, and one tap takes both off', async () => {
    await heart({ climbUuid: 'cl-m', boardType: 'moonboard', at: MONDAY });
    await heart({ climbUuid: 'cl-m-old', boardType: 'moonboard', at: TUESDAY });
    expect(await everyRead()).toEqual(['cl-m']);
    expect(await tapHeart('cl-m')).toEqual({ favorited: false });
    expect(await storedFavorites()).toEqual([]);
  });

  it('leaves out, and does not count, a climb hearted only through a duplicate with no climb of its own', async () => {
    await heart({ climbUuid: 'cl-a-old', at: TUESDAY });
    await heart({ climbUuid: 'cl-m-old', boardType: 'moonboard', at: MONDAY });
    expect(await listed()).toEqual(['cl-a', 'cl-m']);
    expect(await liked()).toEqual(['cl-m-old']);
    expect(await counted()).toBe(1);
    expect(await setters(OWNER, OWNER, 'LIKED_CLIMBS')).toEqual([{ username: 'moony', climbCount: 1 }]);
  });
});

describe('who can see it', () => {
  beforeEach(() => heart({ climbUuid: 'cl-a', at: MONDAY }));

  describe.each(['CLIMB_LATER', 'LIKED_CLIMBS'] as const)('as %s', (type) => {
    it.each([
      ['a stranger', STRANGER],
      ['nobody signed in', null],
    ])('shows %s nothing, through the list, a view of it or its setters', async (_label, viewer) => {
      const empty = {
        meta: { type, userId: OWNER, userName: 'Climber', userAvatar: null, climbCount: 0 },
        climbs: [],
        totalCount: 0,
        hasMore: false,
      };
      expect(await smartList({ type }, viewer)).toEqual(empty);
      expect(await smartList({ type, view: { sortBy: 'position' } }, viewer)).toEqual(empty);
      expect(await setters(viewer, OWNER, type)).toEqual([]);
      // A climber who does not exist reads the same.
      expect(await smartList({ type, userId: 'climb-later-nobody' }, viewer)).toEqual({
        ...empty,
        meta: { ...empty.meta, userId: 'climb-later-nobody' },
      });
      expect(await setters(viewer, 'climb-later-nobody', type)).toEqual([]);
    });
  });

  it('gives each climber their own entries, and needs a sign-in', async () => {
    expect(await entries(STRANGER)).toEqual([]);
    await expect(entries(null)).rejects.toThrow(/Authentication required/);
    expect((await smartList()).meta).toMatchObject({ userName: `Name of ${OWNER}`, climbCount: 1 });
  });

  it('is counted under the name an installed app can read, and only that one', async () => {
    const counts = await playlistQueries.mySmartPlaylistCounts(null, undefined, ctxFor(OWNER));
    expect(counts).toContainEqual({ type: 'LIKED_CLIMBS', count: 1 });
    expect(counts.map((row) => row.type)).not.toContain('CLIMB_LATER');
  });
});

describe('the smart list', () => {
  beforeEach(async () => {
    await heart({ climbUuid: 'cl-a', angle: 25, at: '2026-03-01T10:00:00.120Z' });
    await heart({ climbUuid: 'cl-b', angle: 50, at: '2026-03-02T10:00:00.000Z' });
    await heart({ climbUuid: 'cl-t', boardType: 'tension', at: '2026-03-03T10:00:00.000Z' });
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

  it('is newest first, page by page', async () => {
    const first = await smartList({ pageSize: 2 });
    const second = await smartList({ pageSize: 2, page: 1 });
    expect(first.climbs.map((climb) => climb.uuid)).toEqual(['cl-t', 'cl-b']);
    expect(first).toMatchObject({ totalCount: 3, hasMore: true });
    expect(second.climbs.map((climb) => climb.uuid)).toEqual(['cl-a']);
    expect(second.hasMore).toBe(false);
  });

  it('shows each climb at the active board’s angle, else its favourite’s, else its most climbed', async () => {
    const angles = async (input: Parameters<typeof smartList>[0]) =>
      Object.fromEntries((await smartList(input)).climbs.map((climb) => [climb.uuid, climb.angle]));

    // cl-b has no stats at 50, and nobody knows the angle cl-t was hearted at.
    expect(await angles({})).toEqual({ 'cl-a': 25, 'cl-b': 40, 'cl-t': 40 });
    expect(await angles({ activeBoardName: 'kilter', activeAngle: 40 })).toEqual({
      'cl-a': 40,
      'cl-b': 40,
      'cl-t': 40,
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
