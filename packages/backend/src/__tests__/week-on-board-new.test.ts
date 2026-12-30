/** New on Home, its full list and its cache, on the test Postgres (docs/data/trending.md, "The lists"). */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));
const cache = vi.hoisted(() => new Map<string, string>());
vi.mock('../utils/redis-read-through', () => ({
  readThroughRedis: async ({ key, load }: { key: string; load: () => Promise<unknown> }) => {
    if (!cache.has(key)) {
      cache.set(key, JSON.stringify(await load()));
    }
    return JSON.parse(cache.get(key)!);
  },
}));

import { db } from '../db/client';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';
import { savePickedLevel } from '../services/board-level/level-for-board';
import { newClimbsCacheKey } from '../services/week-on-board/lists';
import {
  addBoard,
  addManyNew,
  addNew,
  clearWorld,
  daysAgo,
  follow,
  FRIEND,
  fullList,
  KILTER,
  logClimb,
  namesOf,
  seedWorld,
  signedIn,
  STRANGER,
  uuidOf,
  VIEWER,
  weekOnBoard,
} from './helpers/week-on-board-world';

const newNames = async () => namesOf((await weekOnBoard()).new);
const newClimbKeys = () => [...cache.keys()].filter((key) => key.startsWith('new-climbs:'));

beforeEach(async () => {
  await seedWorld();
  cache.clear();
  await addNew('most', 30);
  await addNew('more', 20);
  await addNew('some', 10);
});
afterAll(clearWorld);

describe('New on a board', () => {
  it('holds climbs set in the last 30 days with 3 ascents, counted from the stats alone', async () => {
    await addNew('two-ascents', 2);
    await addNew('three-ascents', 3, { days: 29 });
    await addNew('last-month', 99, { days: 31 });
    await addNew('two-angles', 7, { statsAngle: 50, grade: 24 });
    await db.insert(schema.boardClimbStats).values({
      boardType: 'kilter',
      climbUuid: uuidOf('two-angles'),
      angle: 30,
      displayDifficulty: 18,
      ascensionistCount: 6,
      faAt: '2026-12-01 10:00:00',
    });
    // The trending job's own record says otherwise, and must not matter.
    await db.insert(schema.boardClimbAscentDays).values({
      boardType: 'kilter',
      climbUuid: uuidOf('two-ascents'),
      angle: 40,
      day: daysAgo(1).toISOString().slice(0, 10),
      ascensionistCount: 500,
      gained: 500,
    });

    const { new: list, trending } = await weekOnBoard();
    expect(trending.climbs).toEqual([]);
    expect(list).toMatchObject({ step: 'MONTH_ALL_GRADES', grades: null, totalCount: 5 });
    expect(namesOf(list)).toEqual(['most', 'more', 'two-angles', 'some', 'three-ascents']);
    expect(list.climbs[2]).toMatchObject({
      climb: { angle: 50 },
      reason: {
        isNew: true,
        countKind: 'ASCENTS',
        count: 13,
        sends: 13,
        usualCount: null,
        topAngle: 50,
        grade: 24,
        gradeSource: 'CATALOGUE',
        firstAscentAt: '2026-12-01T10:00:00Z',
      },
    });
  });

  it('starts at the climber’s level, with no grade up, and falls back to every grade', async () => {
    await savePickedLevel(VIEWER, KILTER, { minDifficultyId: 20, maxDifficultyId: 21 }, db);
    await addNew('v6', 90, { grade: 22 });
    expect((await weekOnBoard()).new).toMatchObject({
      step: 'MONTH_AT_LEVEL',
      grades: { minGrade: 20, maxGrade: 21 },
      totalCount: 3,
    });

    await logClimb(uuidOf('some'), VIEWER);
    const allGrades = (await weekOnBoard()).new;
    expect(allGrades).toMatchObject({ step: 'MONTH_ALL_GRADES', grades: null, totalCount: 3 });
    expect(allGrades.climbs.map(({ climb, reason }) => [climb.name, reason.tag])).toEqual([
      ['v6', 'A_STEP_UP'],
      ['most', 'IN_YOUR_RANGE'],
      ['more', 'IN_YOUR_RANGE'],
    ]);
  });

  it('takes a climb with fewer ascents from a setter they follow, by name or by account', async () => {
    await addNew('by-friend', 0, { userId: FRIEND });
    await addNew('by-name', 1, { setterUsername: 'crusher' });
    await addNew('by-friend-popular', 40, { userId: FRIEND });
    expect(await newNames()).toEqual(['by-friend-popular', 'most', 'more', 'some']);

    await follow(FRIEND);
    await db.insert(schema.setterFollows).values({ followerId: VIEWER, setterUsername: 'crusher' });
    const { climbs } = (await weekOnBoard()).new;
    expect(climbs.map(({ climb, reason }) => [climb.name, reason.isSetterFollowed])).toEqual([
      ['by-friend-popular', true],
      ['most', false],
      ['more', false],
      ['some', false],
      ['by-name', true],
      ['by-friend', true],
    ]);

    await db.insert(schema.userBlocks).values({ blockerId: FRIEND, blockedId: VIEWER });
    const blocked = (await weekOnBoard()).new.climbs;
    expect(blocked.map(({ climb }) => climb.name)).toEqual(['by-friend-popular', 'most', 'more', 'some', 'by-name']);
    expect(blocked[0].reason.isSetterFollowed).toBe(false);
  });

  it('says a grade is the setter’s only while nobody has climbed it there', async () => {
    await follow(FRIEND);
    await addNew('unclimbed', 0, { userId: FRIEND });
    await addNew('by-the-crowd', 15, { crowdGrade: 22 });
    const { climbs } = (await weekOnBoard()).new;
    expect(climbs.map(({ climb, reason }) => [climb.name, reason.grade, reason.gradeSource])).toEqual([
      ['most', 20, 'CATALOGUE'],
      ['more', 20, 'CATALOGUE'],
      ['by-the-crowd', 22, 'CROWD'],
      ['some', 20, 'CATALOGUE'],
      ['unclimbed', 20, 'SETTER'],
    ]);
  });

  it('leaves out a climb whose hold sets are unknown, except on a MoonBoard', async () => {
    await addNew('unknown-sets', 90, { requiredSetIds: null });
    expect(await newNames()).toEqual(['most', 'more', 'some']);
    // The MoonBoard test below has only such problems, on a board with sets.
  });

  it('is counted on a Decoy, where the other recommendations have no card', async () => {
    for (const name of ['a', 'b', 'c']) {
      await addNew(`decoy-${name}`, 5, { boardType: 'decoy', layoutId: 2, compatibleSizeIds: [1] });
    }
    const boardUuid = await addBoard('decoy', VIEWER, { boardType: 'decoy', layoutId: 2, sizeId: 1 });
    const counts = await playlistQueries.mySmartPlaylistCounts(null, { boardUuid }, signedIn(VIEWER));
    expect(counts.filter(({ type }) => type.startsWith('RECOMMENDED_'))).toEqual([
      { type: 'RECOMMENDED_FRESH', count: 3 },
    ]);
    expect((await fullList('RECOMMENDED_FRESH', { boardUuid })).totalCount).toBe(3);
  });

  it('keeps a MoonBoard to problems set at the angle they climb it at', async () => {
    const moon = { boardType: 'moonboard', layoutId: 2, compatibleSizeIds: null, requiredSetIds: null };
    for (const name of ['a', 'b', 'c']) {
      await addNew(`moon-${name}`, 5, { ...moon, angle: 40 });
    }
    await addNew('moon-25', 50, { ...moon, angle: 25, statsAngle: 25 });
    const boardUuid = await addBoard('moon', VIEWER, { boardType: 'moonboard', layoutId: 2, sizeId: 1 });
    expect(namesOf((await weekOnBoard({ boardUuid })).new)).toEqual(['moon-a', 'moon-b', 'moon-c']);
    expect((await weekOnBoard({ boardUuid, angle: 25 })).new.climbs).toEqual([]);
  });

  it('is the whole of Fresh, whose card counts the same climbs', async () => {
    await logClimb(uuidOf('more'), VIEWER, { status: 'attempt' });
    const list = await fullList('RECOMMENDED_FRESH');
    expect(list.climbs.map(({ name }) => name)).toEqual(['most', 'more', 'some']);
    expect(list.reasons?.map(({ tag, isNew }) => [tag, isNew])).toEqual([
      [null, true],
      ['YOUR_PROJECT', true],
      [null, true],
    ]);
    for (const selection of [undefined, { boardUuid: uuidOf('home') }]) {
      const counts = await playlistQueries.mySmartPlaylistCounts(null, selection, signedIn(VIEWER));
      expect(counts.find(({ type }) => type === 'RECOMMENDED_FRESH')?.count).toBe(list.totalCount);
    }
  });
});

describe('the cached half of New', () => {
  it('is shared by climbers and holds nothing about any of them', async () => {
    await addBoard('strangers', STRANGER, KILTER);
    await follow(FRIEND);
    await addNew('by-friend', 1, { userId: FRIEND });
    await addNew('spare', 5);
    await logClimb(uuidOf('most'), VIEWER);
    await logClimb(uuidOf('more'), VIEWER, { status: 'attempt' });

    const viewers = (await weekOnBoard()).new;
    expect(namesOf(viewers)).toEqual(['more', 'some', 'spare', 'by-friend']);
    expect(newClimbKeys()).toHaveLength(1);
    const [cached] = [...cache.values()];
    expect(cached).not.toContain('by-friend');
    expect(cached).toContain(uuidOf('most'));
    expect(newClimbKeys()[0]).not.toContain(VIEWER);

    const strangers = (await weekOnBoard({ boardUuid: uuidOf('strangers') }, STRANGER)).new;
    expect(namesOf(strangers)).toEqual(['most', 'more', 'some', 'spare']);
    expect(strangers.climbs.every(({ reason }) => reason.tag === null && !reason.isSetterFollowed)).toBe(true);
    expect(newClimbKeys()).toHaveLength(1);
  });

  it('never shows a climb that was sent, hidden or unlisted since', async () => {
    for (const name of ['spare-a', 'spare-b', 'spare-c']) {
      await addNew(name, 5);
    }
    expect(await newNames()).toHaveLength(6);
    await logClimb(uuidOf('most'), VIEWER);
    await db
      .update(schema.boardClimbs)
      .set({ isHidden: true })
      .where(eq(schema.boardClimbs.uuid, uuidOf('more')));
    await db
      .update(schema.boardClimbs)
      .set({ isListed: false })
      .where(eq(schema.boardClimbs.uuid, uuidOf('some')));
    expect(await newNames()).toEqual(['spare-a', 'spare-b', 'spare-c']);
  });

  it('never shows a climb hidden between two pages', async () => {
    for (const [name, ascents] of Object.entries({ fourth: 9, fifth: 8, sixth: 7, seventh: 6 })) {
      await addNew(name, ascents);
    }
    const readPage = async (page: number) => {
      const { climbs, totalCount, hasMore } = await fullList('RECOMMENDED_FRESH', { page, pageSize: 3 });
      return { names: climbs.map(({ name }) => name), totalCount, hasMore };
    };
    expect(await readPage(0)).toEqual({ names: ['most', 'more', 'some'], totalCount: 7, hasMore: true });
    await db
      .update(schema.boardClimbs)
      .set({ isHidden: true })
      .where(eq(schema.boardClimbs.uuid, uuidOf('fifth')));
    expect(await readPage(1)).toEqual({ names: ['fourth', 'sixth', 'seventh'], totalCount: 6, hasMore: false });
  });

  it('fills the page past a crowd of climbs unlisted at once, and shows none of them', async () => {
    const crowd = Array.from({ length: 700 }, (_, index) => `crowd-${index}`);
    await addManyNew(crowd, 50);
    expect((await weekOnBoard({ limit: 3 })).new.totalCount).toBe(703);
    await db
      .update(schema.boardClimbs)
      .set({ isListed: false })
      .where(inArray(schema.boardClimbs.uuid, crowd.map(uuidOf)));

    const home = (await weekOnBoard({ limit: 3 })).new;
    expect(namesOf(home)).toEqual(['most', 'more', 'some']);
    expect(home.totalCount).toBe(3);
    expect((await fullList('RECOMMENDED_FRESH')).climbs).toHaveLength(3);

    await db
      .update(schema.boardClimbs)
      .set({ isListed: false })
      .where(eq(schema.boardClimbs.uuid, uuidOf('some')));
    expect((await weekOnBoard({ limit: 3 })).new).toEqual({ step: null, grades: null, totalCount: 0, climbs: [] });
  });

  it('is keyed on the board and the day, and on the angle only where that decides', () => {
    const target = { ...KILTER, sizeId: 10, angle: 40, setIds: [20, 1] };
    const now = new Date('2026-12-30T10:00:00Z');
    expect(newClimbsCacheKey(target, now)).toBe('new-climbs:v1:2026-12-30:kilter:1:10:1,20:any');
    expect(newClimbsCacheKey({ ...target, setIds: [1, 20], angle: 25 }, now)).toBe(newClimbsCacheKey(target, now));
    const keys = [
      newClimbsCacheKey(target, now),
      newClimbsCacheKey({ ...target, sizeId: 7 }, now),
      newClimbsCacheKey({ ...target, setIds: null }, now),
      newClimbsCacheKey({ ...target, setAngleOnly: true }, now),
      newClimbsCacheKey({ ...target, setAngleOnly: true, angle: 25 }, now),
      newClimbsCacheKey(target, new Date('2026-12-31T00:00:00Z')),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('serves every grade, the full list and the card count from one entry', async () => {
    await savePickedLevel(VIEWER, KILTER, { minDifficultyId: 20, maxDifficultyId: 21 }, db);
    await addNew('v3', 50, { grade: 16 });
    expect((await weekOnBoard()).new).toMatchObject({ step: 'MONTH_AT_LEVEL', totalCount: 3 });
    // Set after the entry was made: nobody sees it until that runs out.
    await addNew('late', 99);
    expect((await fullList('RECOMMENDED_FRESH')).totalCount).toBe(3);
    const counts = await playlistQueries.mySmartPlaylistCounts(null, { boardUuid: uuidOf('home') }, signedIn(VIEWER));
    expect(counts.find(({ type }) => type === 'RECOMMENDED_FRESH')?.count).toBe(3);
    expect(newClimbKeys()).toHaveLength(1);
  });
});

it('counts every climb, however many there are', async () => {
  const names = Array.from({ length: 1005 }, (_, index) => `bulk-${index}`);
  await addManyNew(names, 4);
  expect((await weekOnBoard({ limit: 3 })).new).toMatchObject({ totalCount: 1008, climbs: { length: 3 } });
  await logClimb(uuidOf(names[1000]), VIEWER);
  expect((await weekOnBoard({ limit: 3 })).new.totalCount).toBe(1007);
});
