/** Trending on Home and its full list, on the test Postgres (docs/data/trending.md, "The lists"). */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../utils/redis-read-through', () => ({
  readThroughRedis: ({ load }: { load: () => Promise<unknown> }) => load(),
}));

import { db } from '../db/client';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';
import { clearPickedLevel, savePickedLevel } from '../services/board-level/level-for-board';
import {
  addAlias,
  addBoard,
  addClimb,
  addNew,
  addRising,
  clearWorld,
  daysAgo,
  finishTrendingRun,
  followBoard,
  FRIEND,
  fullList,
  KILTER,
  logClimb,
  namesOf,
  seedWorld,
  signedIn,
  signedOut,
  STRANGER,
  uuidOf,
  VIEWER,
  weekOnBoard,
} from './helpers/week-on-board-world';

// Difficulty ids: V4 = 18, 19; V5 = 20, 21; V6 = 22; V7 = 23; V8 = 24, 25.
const pickV5 = () => savePickedLevel(VIEWER, KILTER, { minDifficultyId: 20, maxDifficultyId: 21 }, db);
const NOTHING = { step: null, grades: null, totalCount: 0, climbs: [] };

async function addThreeRising(windows = [7, 28]): Promise<void> {
  await addRising('most', 30, { windows });
  await addRising('more', 20, { windows });
  await addRising('some', 10, { windows });
}

beforeEach(async () => {
  await seedWorld();
});
afterAll(clearWorld);

describe('before the table can be trusted', () => {
  it('is empty while the job never ran, and once it stopped running', async () => {
    await addThreeRising();
    expect(await weekOnBoard()).toEqual({ level: null, trending: NOTHING, new: NOTHING });
    expect(await fullList('RECOMMENDED_TRENDING')).toMatchObject({
      step: null,
      climbs: [],
      reasons: [],
      totalCount: 0,
    });

    await finishTrendingRun({ hoursAgo: 72 });
    expect((await weekOnBoard()).trending).toEqual(NOTHING);
  });

  it('leaves out the app rows until seven nights are on record, and keeps ours', async () => {
    await addThreeRising();
    await addRising('from-the-apps', 40, { source: 'app' });
    await finishTrendingRun({ nights: 6 });
    expect(namesOf((await weekOnBoard()).trending)).toEqual(['most', 'more', 'some']);

    await finishTrendingRun({ nights: 7 });
    expect(namesOf((await weekOnBoard()).trending)).toEqual(['from-the-apps', 'most', 'more', 'some']);
  });

  it('hides only the window whose rows are over 48 hours old', async () => {
    await finishTrendingRun();
    for (const [index, name] of ['one', 'two', 'three'].entries()) {
      await addRising(`month-${name}`, 50 - index, { windows: [28], hoursAgo: 49 });
    }
    expect((await weekOnBoard()).trending).toEqual(NOTHING);

    await pickV5();
    await addThreeRising([7]);
    const { trending } = await weekOnBoard();
    expect(trending).toMatchObject({ step: 'WEEK_AT_LEVEL', totalCount: 3 });
    expect(namesOf(trending)).toEqual(['most', 'more', 'some']);
  });

  it('is empty when nothing rises', async () => {
    await finishTrendingRun();
    expect((await weekOnBoard()).trending).toEqual(NOTHING);
  });
});

describe('the grades', () => {
  beforeEach(async () => {
    await finishTrendingRun();
    await addRising('v4', 50, { grade: 19 });
    await addRising('v5', 40, { grade: 21 });
    await addRising('v5-by-the-crowd', 30, { grade: 23, crowdGrade: 20.4 });
    await addRising('v6', 20, { grade: 22 });
    await addRising('v7', 60, { grade: 23 });
  });

  it('are the level on this board and one grade up, by the crowd grade when there is one', async () => {
    await pickV5();
    const { level, trending } = await weekOnBoard();
    expect(level).toMatchObject({ minGrade: 20, maxGrade: 21, source: 'PICKED' });
    expect(trending).toMatchObject({ step: 'WEEK_AT_LEVEL', grades: { minGrade: 20, maxGrade: 22 }, totalCount: 3 });
    expect(
      trending.climbs.map(({ climb, reason }) => [climb.name, reason.tag, reason.grade, reason.gradeSource]),
    ).toEqual([
      ['v5', 'IN_YOUR_RANGE', 21, 'SETTER'],
      ['v5-by-the-crowd', 'IN_YOUR_RANGE', 20, 'CROWD'],
      ['v6', 'A_STEP_UP', 22, 'SETTER'],
    ]);
  });

  it('are all of them for a climber without a level here, over 28 days, even with sends on another board', async () => {
    await logClimb(await addRising('moon', 9, { boardType: 'moonboard', layoutId: 2, crowdGrade: 20 }), VIEWER, {
      boardType: 'moonboard',
    });
    const { level, trending } = await weekOnBoard();
    expect(level).toBeNull();
    expect(trending).toMatchObject({ step: 'MONTH_ALL_GRADES', grades: null, totalCount: 5 });
    expect(namesOf(trending)).toEqual(['v7', 'v4', 'v5', 'v5-by-the-crowd', 'v6']);
    expect(trending.climbs.every(({ reason }) => reason.tag === null)).toBe(true);
  });

  it('are all of them when the request names no board, as no level is read then', async () => {
    await pickV5();
    const list = await fullList('RECOMMENDED_TRENDING', { boardUuid: undefined });
    expect(list).toMatchObject({ step: 'MONTH_ALL_GRADES', totalCount: 5 });
  });

  it('add at most two climbs at their best grade', async () => {
    // Ten V5 sends over three recent days, and one V8 long ago.
    for (let index = 0; index < 10; index += 1) {
      const sent = await addClimb(`sent-${index}`, { crowdGrade: 20 });
      await logClimb(sent, VIEWER, { climbedAt: daysAgo((index % 3) + 1).toISOString() });
    }
    const hardest = await addClimb('hardest', { crowdGrade: 24 });
    await logClimb(hardest, VIEWER, { climbedAt: daysAgo(300).toISOString() });
    await addRising('v8-most', 90, { crowdGrade: 25 });
    await addRising('v8-more', 80, { crowdGrade: 24 });
    await addRising('v8-third', 70, { crowdGrade: 24 });

    const { level, trending } = await weekOnBoard();
    expect(level).toMatchObject({ source: 'USUAL_RANGE', minGrade: 20, maxGrade: 21, bestGrade: 24 });
    expect(namesOf(trending)).toEqual(['v8-most', 'v8-more', 'v5', 'v5-by-the-crowd', 'v6']);
    expect(trending.climbs[0].reason.tag).toBe('AT_YOUR_BEST');
  });
});

describe('the steps', () => {
  beforeEach(async () => {
    await finishTrendingRun();
    await pickV5();
  });

  it('go from 7 days to 28 at their level, then to every grade, and need three climbs', async () => {
    await addRising('week-one', 9);
    await addRising('week-two', 8);
    await addRising('easy', 50, { grade: 12, windows: [28] });
    expect((await weekOnBoard()).trending).toMatchObject({ step: 'MONTH_ALL_GRADES', totalCount: 3, grades: null });

    await addRising('month-only', 7, { windows: [28] });
    const month = (await weekOnBoard()).trending;
    expect(month).toMatchObject({ step: 'MONTH_AT_LEVEL', totalCount: 3 });
    expect(namesOf(month)).toEqual(['week-one', 'week-two', 'month-only']);

    await addRising('week-three', 6);
    const week = (await weekOnBoard()).trending;
    expect(week.step).toBe('WEEK_AT_LEVEL');
    expect(namesOf(week)).toEqual(['week-one', 'week-two', 'week-three']);
  });

  it('give nothing when no step has three', async () => {
    await addRising('one', 9);
    await addRising('two', 8);
    expect((await weekOnBoard()).trending).toEqual(NOTHING);
  });
});

describe('the climbs', () => {
  beforeEach(async () => {
    await finishTrendingRun();
    await addThreeRising();
  });

  it('are not ones they sent, at any angle or under an old uuid, and are still their projects', async () => {
    await logClimb(await addRising('sent-steeper', 90), VIEWER, { angle: 55 });
    await logClimb(await addAlias('old-uuid', await addRising('sent-before', 80)), VIEWER);
    await logClimb(await addRising('project', 70), VIEWER, { status: 'attempt' });
    await logClimb(await addRising('sent-by-another', 60), STRANGER);

    const { trending } = await weekOnBoard();
    expect(namesOf(trending)).toEqual(['project', 'sent-by-another', 'most', 'more', 'some']);
    expect(trending.climbs.map(({ reason }) => reason.tag)).toEqual(['YOUR_PROJECT', null, null, null, null]);
  });

  it('may have unknown hold sets on a MoonBoard only', async () => {
    const moon = { boardType: 'moonboard', layoutId: 2, compatibleSizeIds: null, requiredSetIds: null, angle: 40 };
    for (const [name, extra] of Object.entries({ one: 3, two: 2, three: 1 })) {
      await addRising(`moon-${name}`, extra, moon);
    }
    await finishTrendingRun({ boardType: 'moonboard' });
    const boardUuid = await addBoard('moon', VIEWER, { boardType: 'moonboard', layoutId: 2, sizeId: 1 });
    expect(namesOf((await weekOnBoard({ boardUuid })).trending)).toEqual(['moon-one', 'moon-two', 'moon-three']);

    await addRising('unknown-sets', 90, { requiredSetIds: null });
    expect(namesOf((await weekOnBoard()).trending)).toEqual(['most', 'more', 'some']);
  });

  it('are public ones that fit the board', async () => {
    await addRising('hidden', 90, { isHidden: true });
    await addRising('unlisted', 90, { isListed: false });
    await addRising('draft', 90, { isDraft: true });
    await addRising('other-size', 90, { compatibleSizeIds: [7] });
    await addRising('other-sets', 90, { requiredSetIds: [2] });
    await addRising('other-layout', 90, { layoutId: 8 });
    // The job leaves these to New; a climb published since last night still can't be on both.
    await addRising('just-published', 90, { publishedAt: daysAgo(2).toISOString() });
    expect(namesOf((await weekOnBoard()).trending)).toEqual(['most', 'more', 'some']);
  });

  it('stay when a block stands between the viewer and the setter', async () => {
    await addRising('by-blocked', 90, { userId: STRANGER, setterUsername: 'blocked-setter' });
    await db.insert(schema.setterFollows).values({ followerId: VIEWER, setterUsername: 'blocked-setter' });
    expect((await weekOnBoard()).trending.climbs[0].reason.isSetterFollowed).toBe(true);
    await db.insert(schema.userBlocks).values({ blockerId: VIEWER, blockedId: STRANGER });

    const [first] = (await weekOnBoard()).trending.climbs;
    expect(first).toMatchObject({ climb: { name: 'by-blocked' }, reason: { isSetterFollowed: false } });
  });

  it('say climbers for our logs and ascents for the app counts', async () => {
    await addRising('app', 88, { source: 'app', topAngle: 45 });
    const { climbs } = (await weekOnBoard()).trending;
    expect(climbs[0]).toMatchObject({
      climb: { name: 'app', angle: 45 },
      reason: { isNew: false, countKind: 'ASCENTS', count: 90, usualCount: 2, sends: 88, topAngle: 45 },
    });
    expect(climbs[1].reason).toMatchObject({ countKind: 'CLIMBERS', count: 32, usualCount: 2, sends: 30 });
  });
});

describe('the board', () => {
  it('can be any catalogue board they own or follow, never a spray wall or somebody else’s', async () => {
    const decoy = { boardType: 'decoy', layoutId: 2, compatibleSizeIds: [1] };
    const spray = { boardType: 'spray', layoutId: 90_001, compatibleSizeIds: [1] };
    for (const [name, extra] of Object.entries({ one: 3, two: 2, three: 1 })) {
      await addRising(`decoy-${name}`, extra, decoy);
      await addRising(`spray-${name}`, extra, spray);
      await addNew(`spray-new-${name}`, 9, spray);
    }
    await addThreeRising();
    for (const boardType of ['kilter', 'decoy', 'spray']) {
      await finishTrendingRun({ boardType });
    }
    const decoyUuid = await addBoard('decoy', VIEWER, { boardType: 'decoy', layoutId: 2, sizeId: 1 });
    expect(namesOf((await weekOnBoard({ boardUuid: decoyUuid })).trending)).toEqual([
      'decoy-one',
      'decoy-two',
      'decoy-three',
    ]);
    expect((await fullList('RECOMMENDED_TRENDING', { boardUuid: decoyUuid })).totalCount).toBe(3);

    const sprayUuid = await addBoard('spray', VIEWER, { boardType: 'spray', layoutId: 90_001, sizeId: 1 });
    const strangersUuid = await addBoard('strangers', STRANGER, KILTER);
    for (const boardUuid of [sprayUuid, strangersUuid, uuidOf('missing')]) {
      expect(await weekOnBoard({ boardUuid })).toEqual({ level: null, trending: NOTHING, new: NOTHING });
      expect((await fullList('RECOMMENDED_TRENDING', { boardUuid })).climbs).toEqual([]);
      expect((await fullList('RECOMMENDED_FRESH', { boardUuid })).climbs).toEqual([]);
    }
  });

  it('can be one they follow, until its owner makes it private', async () => {
    await finishTrendingRun();
    await addThreeRising();
    for (const name of ['new-a', 'new-b', 'new-c']) {
      await addNew(name, 5);
    }
    const boardUuid = await addBoard('followed', STRANGER, KILTER);
    await followBoard(boardUuid);
    const open = await weekOnBoard({ boardUuid });
    expect([open.trending.totalCount, open.new.totalCount]).toEqual([3, 3]);

    await db
      .insert(schema.resourcePrivacy)
      .values({ kind: 'board', resourceId: boardUuid, ownerId: STRANGER, audience: 'only_me' });
    expect(await weekOnBoard({ boardUuid })).toEqual({ level: null, trending: NOTHING, new: NOTHING });
    expect((await fullList('RECOMMENDED_FRESH', { boardUuid })).climbs).toEqual([]);
  });

  it('is refused at a size it does not come in, and to a signed-out caller', async () => {
    await expect(weekOnBoard({ sizeId: 9999 })).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    await expect(
      playlistQueries.weekOnBoard(null, { input: { boardUuid: uuidOf('home') } }, signedOut),
    ).rejects.toThrow('Authentication required');
  });
});

describe('the full list', () => {
  beforeEach(async () => {
    await finishTrendingRun();
    await addThreeRising();
    await addRising('least', 5);
  });

  it('pages through what Home shows the top of, with a reason for each climb', async () => {
    const first = await fullList('RECOMMENDED_TRENDING', { pageSize: 3 });
    const last = await fullList('RECOMMENDED_TRENDING', { pageSize: 3, page: 1 });
    const pastTheEnd = await fullList('RECOMMENDED_TRENDING', { pageSize: 3, page: 2 });
    expect([...first.climbs, ...last.climbs].map(({ name }) => name)).toEqual(['most', 'more', 'some', 'least']);
    expect([first, last, pastTheEnd].map(({ totalCount, hasMore }) => [totalCount, hasMore])).toEqual([
      [4, true],
      [4, false],
      [4, false],
    ]);
    expect(first.reasons?.map(({ climbUuid }) => climbUuid)).toEqual(first.climbs.map(({ uuid }) => uuid));
    expect((await weekOnBoard({ limit: 3 })).trending).toMatchObject({ step: first.step, totalCount: 4 });
  });

  it('is only for its climber, takes no filters, and is left out of the counts', async () => {
    for (const ctx of [signedIn(STRANGER), signedOut]) {
      expect(await fullList('RECOMMENDED_TRENDING', {}, ctx)).toMatchObject({ climbs: [], totalCount: 0 });
    }
    await expect(
      playlistQueries.smartPlaylist(
        null,
        { input: { type: 'RECOMMENDED_TRENDING', userId: VIEWER, view: {} } },
        signedIn(VIEWER),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    const counts = await playlistQueries.mySmartPlaylistCounts(null, { boardUuid: uuidOf('home') }, signedIn(VIEWER));
    expect(counts.map(({ type }) => type)).not.toContain('RECOMMENDED_TRENDING');
  });
});

describe('climbers they follow', () => {
  it('are named and counted only from logs the viewer may see', async () => {
    await finishTrendingRun();
    await addThreeRising();
    const friends = [FRIEND, ...['a', 'b', 'c'].map((name) => uuidOf(`friend-${name}`))];
    await db
      .insert(schema.users)
      .values(friends.slice(1).map((id) => ({ id, email: `${id}@example.invalid`, name: id })));
    await db.insert(schema.userFollows).values(friends.map((followingId) => ({ followerId: VIEWER, followingId })));
    const climbUuid = uuidOf('most');
    const alias = await addAlias('most-before', climbUuid);
    await logClimb(climbUuid, FRIEND, { status: 'attempt', climbedAt: daysAgo(9).toISOString() });
    await logClimb(alias, FRIEND, { climbedAt: daysAgo(8).toISOString() });
    await logClimb(climbUuid, friends[1], { climbedAt: daysAgo(3).toISOString() });
    const onlyMe = await logClimb(climbUuid, friends[2]);
    await db
      .insert(schema.contentPrivacy)
      .values({ entityType: 'tick', entityId: onlyMe, ownerId: friends[2], audience: 'only_me' });
    await logClimb(climbUuid, friends[3]);
    await logClimb(climbUuid, STRANGER);

    const reason = async () => (await weekOnBoard()).trending.climbs[0].reason;
    expect(await reason()).toMatchObject({
      followedClimberCount: 3,
      followedClimbers: [{ id: friends[3] }, { id: friends[1] }, { id: FRIEND, displayName: FRIEND }],
    });

    await db.insert(schema.userBlocks).values({ blockerId: friends[3], blockedId: VIEWER });
    expect(await reason()).toMatchObject({
      followedClimberCount: 2,
      followedClimbers: [{ id: friends[1] }, { id: FRIEND }],
    });
    await db.delete(schema.userFollows).where(eq(schema.userFollows.followingId, FRIEND));
    expect((await reason()).followedClimberCount).toBe(1);
  });
});

it('reads the level once for both lists, from this board', async () => {
  await finishTrendingRun();
  await addThreeRising();
  for (const name of ['new-a', 'new-b', 'new-c']) {
    await addNew(name, 5);
  }
  await pickV5();
  const both = await weekOnBoard();
  expect([both.trending.step, both.new.step]).toEqual(['WEEK_AT_LEVEL', 'MONTH_AT_LEVEL']);
  await clearPickedLevel(VIEWER, KILTER, db);
  const without = await weekOnBoard();
  expect([without.trending.step, without.new.step]).toEqual(['MONTH_ALL_GRADES', 'MONTH_ALL_GRADES']);
});
