/**
 * What the recommendation lists do with a board level, on the test Postgres: which
 * board they are for, that "At your level" and its count agree, and that a request
 * without a board gives what it gave before levels per board.
 *
 * The access cases belong with spray-visibility-sweep.test.ts, which is over the file
 * length cap and can't grow. Its allow-list row for `mySmartPlaylistCounts` points here.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';

const rateLimit = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: rateLimit }));
// A catalogue count another worker cached would hide what these boards hold.
vi.mock('../utils/redis-read-through', () => ({
  readThroughRedis: ({ load }: { load: () => Promise<unknown> }) => load(),
}));
vi.mock('../services/board-level/level-for-board', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/board-level/level-for-board')>();
  return { ...actual, levelForBoard: vi.fn(actual.levelForBoard) };
});

import { db } from '../db/client';
import { boardLevelMutations, boardLevelQueries } from '../graphql/resolvers/board/board-level';
import { resolveRecommendationBoardTarget } from '../graphql/resolvers/playlists/helpers/recommendation-board-target';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';
import { levelForBoard } from '../services/board-level/level-for-board';
import {
  CLIMBER,
  KILTER,
  MOONBOARD,
  PREFIX,
  STRANGER,
  addBoard,
  addCandidate,
  clearBoardLevelWorld,
  daysBefore,
  logSend,
  seedClimbers,
  signedIn,
} from './helpers/board-level-world';

type Selection = { boardUuid?: string | null; sizeId?: number | null; angle?: number | null };

const ctx = signedIn(CLIMBER);

/** The list's climbs from this file, and its total. */
async function atYourLevel(selection: { boardUuid?: string; sizeId?: number; angle?: number } = {}) {
  const list = await playlistQueries.smartPlaylist(
    null,
    { input: { type: 'RECOMMENDED_AT_LEVEL', userId: CLIMBER, pageSize: 50, ...selection } },
    ctx,
  );
  const uuids = list.climbs.map((climb) => climb.uuid).filter((uuid) => uuid.startsWith(PREFIX));
  return { uuids: uuids.sort(), totalCount: list.totalCount };
}

async function recommendationCounts(selection?: Selection): Promise<Map<string, number>> {
  const counts = await playlistQueries.mySmartPlaylistCounts(null, selection, ctx);
  return new Map(counts.filter(({ type }) => type.startsWith('RECOMMENDED_')).map(({ type, count }) => [type, count]));
}

/** Twelve sends over three days, all at one crowd grade: a usual range of that one V grade. */
async function climbSteadilyAt(grade: number): Promise<void> {
  for (let index = 0; index < 12; index += 1) {
    await logSend({ name: `steady-${index}`, grade, climbedAt: daysBefore(new Date(), (index % 3) + 1) });
  }
}

beforeEach(async () => {
  await seedClimbers();
  rateLimit.mockClear();
  vi.mocked(levelForBoard).mockClear();
});
afterAll(clearBoardLevelWorld);

// Difficulty ids: V1 = 14; V2 = 15; V4 = 18, 19; V5 = 20, 21; V6 = 22; V7 = 23.
describe('"At your level" without a board, as installed apps ask for it', () => {
  it('still goes from three grades below their hardest send to one above, by the grade they logged', async () => {
    await addBoard('home', CLIMBER, KILTER);
    // V5 by their own log. No crowd grade, so a board level would find nothing here.
    await logSend({ name: 'own-grade', ownDifficulty: 20 });
    await addCandidate('v1', 14);
    const inBand = [await addCandidate('v2', 15), await addCandidate('v5', 20), await addCandidate('v6', 22)].sort();
    await addCandidate('v7', 23);

    const list = await atYourLevel();
    expect(list.uuids).toEqual(inBand);
    for (const selection of [undefined, {}, { boardUuid: null, sizeId: null, angle: null }]) {
      expect((await recommendationCounts(selection)).get('RECOMMENDED_AT_LEVEL')).toBe(list.totalCount);
    }
    expect(levelForBoard).not.toHaveBeenCalled();
  });

  it('does not read a pick, and a size or an angle alone changes no count', async () => {
    await addBoard('home', CLIMBER, KILTER);
    await logSend({ name: 'own-grade', ownDifficulty: 20 });
    const easy = await addCandidate('v2', 15);
    await boardLevelMutations.pickBoardLevel(null, { input: { ...KILTER, minGrade: 23, maxGrade: 23 } }, ctx);

    expect((await atYourLevel()).uuids).toEqual([easy]);
    expect(await recommendationCounts({ sizeId: 999, angle: 0 })).toEqual(await recommendationCounts());
  });
});

describe('"At your level" on a selected board', () => {
  it('shows a steady V5 climber V5 and V6, while their level stays V5', async () => {
    const boardUuid = await addBoard('home', CLIMBER, KILTER);
    await climbSteadilyAt(20);
    await addCandidate('v4', 19);
    const inBand = [await addCandidate('v5', 21), await addCandidate('v6', 22)].sort();
    await addCandidate('v7', 23);

    const list = await atYourLevel({ boardUuid });
    expect(list.uuids).toEqual(inBand);
    expect((await recommendationCounts({ boardUuid })).get('RECOMMENDED_AT_LEVEL')).toBe(list.totalCount);
    expect(await boardLevelQueries.myBoardLevel(null, KILTER, ctx)).toMatchObject({
      minGrade: 20,
      maxGrade: 21,
      source: 'USUAL_RANGE',
    });
  });

  it('reads the level once for the page and the total', async () => {
    const boardUuid = await addBoard('home', CLIMBER, KILTER);
    await logSend({ name: 'crowd-grade', grade: 20 });
    await atYourLevel({ boardUuid });
    expect(levelForBoard).toHaveBeenCalledTimes(1);
  });

  it('has no MoonBoard list from Kilter sends, and only problems their hold sets can build once they pick', async () => {
    const boardUuid = await addBoard('moon', CLIMBER, { ...MOONBOARD, setIds: '2,3' });
    await logSend({ name: 'kilter-send', grade: 20 });
    const onMoon = { ...MOONBOARD, requiredSetIds: [2] };
    const buildable = [
      await addCandidate('moon-one-set', 18, onMoon),
      await addCandidate('moon-both-sets', 20, { ...onMoon, requiredSetIds: [2, 3] }),
    ].sort();
    await addCandidate('moon-missing-set', 18, { ...onMoon, requiredSetIds: [2, 4] });
    await addCandidate('moon-set-at-25', 18, { ...onMoon, angle: 25 });

    expect(await atYourLevel({ boardUuid })).toEqual({ uuids: [], totalCount: 0 });

    // V4, so the list goes to V5.
    await boardLevelMutations.pickBoardLevel(null, { input: { ...MOONBOARD, minGrade: 18, maxGrade: 19 } }, ctx);
    const list = await atYourLevel({ boardUuid });
    expect(list.uuids).toEqual(buildable);
    expect((await recommendationCounts({ boardUuid })).get('RECOMMENDED_AT_LEVEL')).toBe(list.totalCount);
  });
});

describe('mySmartPlaylistCounts for a board', () => {
  it('counts a board they own or follow and can open, and never another in its place', async () => {
    const homeBoard = await addBoard('home', CLIMBER, KILTER);
    const gymBoard = await addBoard('gym', STRANGER, KILTER);
    const sprayWall = await addBoard('spray', CLIMBER, { boardType: 'spray', layoutId: 990001 });
    await addCandidate('classic', 18);

    // Home has something to count, so a silent fallback to it would show below.
    const homeCount = (await recommendationCounts()).get('RECOMMENDED_CROWD_FAVORITES');
    expect(homeCount).toBeGreaterThan(0);
    expect((await recommendationCounts({ boardUuid: homeBoard })).get('RECOMMENDED_CROWD_FAVORITES')).toBe(homeCount);
    for (const boardUuid of [gymBoard, sprayWall, `${PREFIX}unknown`]) {
      expect((await recommendationCounts({ boardUuid })).size, boardUuid).toBe(0);
    }

    await db.insert(schema.boardFollows).values({ userId: CLIMBER, boardUuid: gymBoard });
    expect((await recommendationCounts({ boardUuid: gymBoard })).size, 'followed').toBe(4);

    await db
      .insert(schema.resourcePrivacy)
      .values({ kind: 'board', resourceId: gymBoard, ownerId: STRANGER, audience: 'only_me' });
    try {
      expect((await recommendationCounts({ boardUuid: gymBoard })).size, 'made Only me').toBe(0);
    } finally {
      await db.delete(schema.resourcePrivacy).where(eq(schema.resourcePrivacy.resourceId, gymBoard));
    }
    expect((await recommendationCounts({ boardUuid: gymBoard })).size, 'public again').toBe(4);

    await db.update(schema.userBoards).set({ deletedAt: new Date() }).where(eq(schema.userBoards.uuid, gymBoard));
    expect((await recommendationCounts({ boardUuid: gymBoard })).size, 'deleted').toBe(0);
  });

  it('refuses a size the board does not come in, in the counts and in the list', async () => {
    const boardUuid = await addBoard('home', CLIMBER, KILTER);
    expect((await recommendationCounts({ boardUuid, sizeId: 7 })).size).toBe(4);
    await expect(recommendationCounts({ boardUuid, sizeId: 999 })).rejects.toThrow('does not come in that size');
    await expect(atYourLevel({ boardUuid, sizeId: 999 })).rejects.toThrow('does not come in that size');
  });

  it('is rate limited', async () => {
    await recommendationCounts();
    expect(rateLimit.mock.calls.map(([userId, operation, limit]) => [userId, operation, limit])).toContainEqual([
      CLIMBER,
      'mySmartPlaylistCounts',
      60,
    ]);
  });
});

describe('the board the recommendations are for', () => {
  const targetFor = (override?: Selection) => resolveRecommendationBoardTarget(CLIMBER, override, db);

  it('is the one they selected, with its own hold sets', async () => {
    await addBoard('home', CLIMBER, KILTER);
    const moonBoard = await addBoard('moon', CLIMBER, { ...MOONBOARD, setIds: '2,3' });
    const gymBoard = await addBoard('gym', STRANGER, { boardType: 'tension', layoutId: 10 });

    expect(await targetFor()).toMatchObject(KILTER);
    expect(await targetFor({ boardUuid: moonBoard, sizeId: 1 })).toEqual({
      ...MOONBOARD,
      sizeId: 1,
      angle: 40,
      setIds: [2, 3],
      setAngleOnly: true,
    });
    expect(await targetFor({ boardUuid: gymBoard })).toBeNull();
    await db.insert(schema.boardFollows).values({ userId: CLIMBER, boardUuid: gymBoard });
    expect(await targetFor({ boardUuid: gymBoard })).toMatchObject({ boardType: 'tension', layoutId: 10 });
  });
});
