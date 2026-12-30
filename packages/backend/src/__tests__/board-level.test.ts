/**
 * A climber's level on a board, on the test Postgres: which sends are evidence, that
 * nothing crosses from another board or another climber, and "At your level" on top.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, like } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { withSerialPlan, type BoardTarget } from '@boardsesh/db/queries';
import type { ConnectionContext } from '@boardsesh/shared-schema';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));

import { db } from '../db/client';
import { boardLevelMutations, boardLevelQueries } from '../graphql/resolvers/board/board-level';
import { resolveRecommendationBoardTarget } from '../graphql/resolvers/playlists/helpers/recommendation-board-target';
import { selectRecommendationClimbRefs } from '../graphql/resolvers/playlists/helpers/recommendation-refs';
import { levelForBoard } from '../services/board-level/level-for-board';

const PREFIX = 'board-level-';
const CLIMBER = `${PREFIX}climber`;
const STRANGER = `${PREFIX}stranger`;
const KILTER = { boardType: 'kilter', layoutId: 1 };
const MOONBOARD = { boardType: 'moonboard', layoutId: 2 };
const NOW = new Date('2026-12-09T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

type Send = {
  name: string;
  grade?: number | null;
  universalGrade?: number;
  confidence?: string;
  gradedAngle?: number;
  userId?: string;
  boardType?: string;
  layoutId?: number;
  angle?: number;
  setAngle?: number;
  stats?: { displayDifficulty: number; benchmarkDifficulty?: number };
  ownDifficulty?: number;
  status?: 'flash' | 'send' | 'attempt';
  climbedAt?: string;
  origin?: 'native' | 'json_import';
  throughAlias?: boolean;
  onlyMe?: boolean;
};

async function logSend(send: Send): Promise<void> {
  const { boardType = 'kilter', layoutId = 1, angle = 40, userId = CLIMBER } = send;
  const climbUuid = `${PREFIX}climb-${send.name}`;
  const aliasUuid = `${PREFIX}alias-${send.name}`;
  const tickUuid = `${PREFIX}tick-${send.name}`;
  await db.insert(schema.boardClimbs).values({
    uuid: climbUuid,
    boardType,
    layoutId,
    angle: send.setAngle ?? angle,
    name: send.name,
    frames: 'p1r1',
    isListed: true,
    isDraft: false,
  });
  if (send.grade !== undefined) {
    await db.insert(schema.boardClimbGrades).values({
      boardType,
      climbUuid,
      angle: send.gradedAngle ?? angle,
      localGrade: send.grade,
      universalGrade: send.universalGrade,
      confidence: send.confidence ?? 'confirmed',
      modelVersion: 'test',
      coeffVersion: 'test',
    });
  }
  if (send.stats) {
    await db.insert(schema.boardClimbStats).values({ boardType, climbUuid, angle, ...send.stats });
  }
  if (send.throughAlias) {
    await db
      .insert(schema.boardClimbAliases)
      .values({ boardType, aliasUuid, canonicalUuid: climbUuid, source: 'board-level-test' });
  }
  await db.insert(schema.boardseshTicks).values({
    uuid: tickUuid,
    userId,
    boardType,
    climbUuid: send.throughAlias ? aliasUuid : climbUuid,
    angle,
    status: send.status ?? 'send',
    difficulty: send.ownDifficulty,
    climbedAt: send.climbedAt ?? daysAgo(1),
    createdAt: NOW.toISOString(),
    origin: send.origin ?? 'native',
  });
  if (send.onlyMe) {
    await db
      .insert(schema.contentPrivacy)
      .values({ entityType: 'tick', entityId: tickUuid, ownerId: userId, audience: 'only_me' });
  }
}

async function clear(): Promise<void> {
  await db.delete(schema.contentPrivacy).where(like(schema.contentPrivacy.entityId, `${PREFIX}%`));
  await db.delete(schema.boardseshTicks).where(like(schema.boardseshTicks.uuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbGrades).where(like(schema.boardClimbGrades.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbStats).where(like(schema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbs).where(like(schema.boardClimbs.uuid, `${PREFIX}%`));
  await db.delete(schema.userBoards).where(like(schema.userBoards.uuid, `${PREFIX}%`));
  await db.delete(schema.users).where(like(schema.users.id, `${PREFIX}%`));
}

const signedIn = (userId: string) =>
  ({ connectionId: `conn-${userId}`, isAuthenticated: true, userId }) as unknown as ConnectionContext;
const signedOut = { connectionId: 'conn-out', isAuthenticated: false } as unknown as ConnectionContext;
const level = (board = KILTER) => withSerialPlan(db, (tx) => levelForBoard(CLIMBER, board, tx, NOW));

beforeEach(async () => {
  await clear();
  await db.insert(schema.users).values([CLIMBER, STRANGER].map((id) => ({ id, email: `${id}@test.com`, name: id })));
});
afterAll(clear);

describe('levelForBoard', () => {
  it('has none without a log, and none on a board type nobody has data for', async () => {
    expect(await level()).toBeNull();
    expect(await level({ boardType: 'grasshopper', layoutId: 1 })).toBeNull();
  });

  it('goes around the best send, at any age, below three days or ten sends', async () => {
    await logSend({ name: 'old', grade: 20, climbedAt: daysAgo(400) });
    await logSend({ name: 'recent', grade: 18 });
    expect(await level()).toEqual({
      minDifficultyId: 16,
      maxDifficultyId: 22,
      source: 'BEST_SEND',
      bestDifficultyId: 20,
    });
  });

  it('gives a regular their usual range, by the day they climbed and with imports', async () => {
    for (let index = 0; index < 12; index += 1) {
      const dayIndex = index % 3;
      await logSend({
        name: `regular-${index}`,
        grade: index < 3 ? [18, 20, 20][dayIndex] : 12,
        climbedAt: daysAgo(dayIndex + 1),
        origin: 'json_import',
      });
    }
    await logSend({ name: 'long-ago', grade: 28, climbedAt: daysAgo(100), origin: 'json_import' });
    expect(await level()).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 21,
      source: 'USUAL_RANGE',
      bestDifficultyId: 28,
    });
  });

  it('reads the crowd grade on the board’s own scale, never the grade they logged', async () => {
    await logSend({ name: 'graded', grade: 20, universalGrade: 18, ownDifficulty: 30 });
    expect(await level()).toMatchObject({ bestDifficultyId: 20 });
  });

  it('leaves out other layouts, other boards and other climbers', async () => {
    await logSend({ name: 'here', grade: 18 });
    await logSend({ name: 'layout', layoutId: 8, grade: 30 });
    await logSend({ name: 'type', boardType: 'tension', grade: 31 });
    await logSend({ name: 'climber', userId: STRANGER, grade: 32 });
    expect(await level()).toMatchObject({ bestDifficultyId: 18 });
    expect(await level(MOONBOARD)).toBeNull();
  });

  it('leaves out tries, future logs and grades nobody should rely on', async () => {
    for (const confidence of ['setter_only', 'cross_angle_estimate', 'moonboard_angle_estimate']) {
      await logSend({ name: confidence, grade: 28, confidence });
    }
    await logSend({ name: 'ungraded', ownDifficulty: 30, stats: { displayDifficulty: 30, benchmarkDifficulty: 30 } });
    await logSend({ name: 'no-local', grade: null, universalGrade: 28 });
    await logSend({ name: 'nan', grade: Number.NaN });
    await logSend({ name: 'other-angle', grade: 28, angle: 40, gradedAngle: 50 });
    await logSend({ name: 'try', grade: 28, status: 'attempt' });
    await logSend({ name: 'future', grade: 28, climbedAt: daysAgo(-1) });
    expect(await level()).toBeNull();
  });

  it('counts their "Only me" logs, and a log on a climb that was folded into another', async () => {
    await logSend({ name: 'private', grade: 18, onlyMe: true });
    expect(await level()).toMatchObject({ bestDifficultyId: 18 });
    await logSend({ name: 'folded', grade: 22, throughAlias: true });
    expect(await level()).toMatchObject({ bestDifficultyId: 22 });
  });

  it('takes a MoonBoard benchmark at the angle it was set at, and no other MoonBoard grade', async () => {
    const onMoon = { boardType: 'moonboard', layoutId: 2, angle: 40 };
    await logSend({ ...onMoon, name: 'plain', stats: { displayDifficulty: 28 } });
    await logSend({
      ...onMoon,
      name: 'wrong-angle',
      setAngle: 25,
      stats: { displayDifficulty: 28, benchmarkDifficulty: 28 },
    });
    await logSend({
      ...onMoon,
      name: 'nan-mark',
      stats: { displayDifficulty: 28, benchmarkDifficulty: Number.NaN },
    });
    expect(await level(MOONBOARD)).toBeNull();
    await logSend({ ...onMoon, name: 'benchmark', stats: { displayDifficulty: 18, benchmarkDifficulty: 18 } });
    expect(await level(MOONBOARD)).toMatchObject({ source: 'BEST_SEND', bestDifficultyId: 18 });
  });
});

describe('the level API', () => {
  const pick = (minGrade: number, maxGrade: number, board = KILTER, ctx = signedIn(CLIMBER)) =>
    boardLevelMutations.pickBoardLevel(null, { input: { ...board, minGrade, maxGrade } }, ctx);

  it('refuses a signed-out caller', async () => {
    await expect(boardLevelQueries.myBoardLevel(null, KILTER, signedOut)).rejects.toThrow('Authentication required');
    await expect(pick(18, 20, KILTER, signedOut)).rejects.toThrow('Authentication required');
  });

  it('keeps one pick per climber and board, and shows it to nobody else', async () => {
    await pick(10, 12);
    expect(await pick(18, 20)).toEqual({ ...KILTER, minGrade: 18, maxGrade: 21, source: 'PICKED', bestGrade: null });
    expect(await boardLevelQueries.myBoardLevel(null, KILTER, signedIn(CLIMBER))).toMatchObject({ minGrade: 18 });
    expect(await boardLevelQueries.myBoardLevel(null, KILTER, signedIn(STRANGER))).toBeNull();
    expect(await boardLevelQueries.myBoardLevel(null, { ...KILTER, layoutId: 8 }, signedIn(CLIMBER))).toBeNull();
    expect(
      await db.select().from(schema.userBoardLevels).where(eq(schema.userBoardLevels.userId, CLIMBER)),
    ).toHaveLength(1);
  });

  it('goes by their sends as soon as one has a trusted grade', async () => {
    await pick(10, 12);
    await logSend({ name: 'first', grade: 20 });
    expect(await pick(10, 12)).toMatchObject({ source: 'BEST_SEND', minGrade: 16, maxGrade: 22 });
  });

  it('refuses a layout that does not exist, a spray wall, and grades the board does not have', async () => {
    await expect(pick(18, 20, { boardType: 'kilter', layoutId: 999 })).rejects.toThrow('Unknown board layout');
    await expect(pick(18, 20, { boardType: 'spray', layoutId: 1 })).rejects.toThrow('Unknown board layout');
    await expect(pick(20, 18)).rejects.toThrow('this board has');
    await expect(pick(18, 99)).rejects.toThrow('this board has');
  });
});

describe('"At your level"', () => {
  const MOON_TARGET: BoardTarget = {
    ...MOONBOARD,
    sizeId: 1,
    angle: 40,
    setIds: null,
    setAngleOnly: true,
  };
  const moonList = () => selectRecommendationClimbRefs('RECOMMENDED_AT_LEVEL', MOON_TARGET, CLIMBER, 0, 20);

  it('has no MoonBoard list for a climber with only Kilter sends until they pick a level there', async () => {
    await logSend({ name: 'kilter-send', grade: 20 });
    const candidateUuid = `${PREFIX}climb-moon-candidate`;
    await db.insert(schema.boardClimbs).values({
      uuid: candidateUuid,
      boardType: 'moonboard',
      layoutId: 2,
      angle: 40,
      name: 'Moon candidate',
      frames: 'p1r1',
      isListed: true,
      isDraft: false,
    });
    await db.insert(schema.boardClimbStats).values({
      boardType: 'moonboard',
      climbUuid: candidateUuid,
      angle: 40,
      displayDifficulty: 18,
      ascensionistCount: 50,
      qualityAverage: 4.5,
    });
    expect(await moonList()).toEqual([]);

    await boardLevelMutations.pickBoardLevel(
      null,
      { input: { ...MOONBOARD, minGrade: 18, maxGrade: 20 } },
      signedIn(CLIMBER),
    );
    expect(await moonList()).toContainEqual({ climbUuid: candidateUuid, boardType: 'moonboard' });
  });
});

describe('the board the recommendations are for', () => {
  const boardOf = async (name: string, ownerId: string, board: { boardType: string; layoutId: number }) => {
    const uuid = `${PREFIX}${name}`;
    await db.insert(schema.userBoards).values({
      ...board,
      uuid,
      slug: uuid,
      ownerId,
      sizeId: board.boardType === 'moonboard' ? 1 : 10,
      setIds: '1,20',
      name,
      angle: 40,
      isPublic: true,
    });
    return uuid;
  };
  const targetFor = (boardUuid?: string) => resolveRecommendationBoardTarget(CLIMBER, { boardUuid }, db);

  it('is the one they selected, owned or followed, and never another in its place', async () => {
    await boardOf('home', CLIMBER, KILTER);
    const moonBoard = await boardOf('moon', CLIMBER, MOONBOARD);
    const gymBoard = await boardOf('gym', STRANGER, { boardType: 'tension', layoutId: 10 });
    const sprayWall = await boardOf('spray', CLIMBER, { boardType: 'spray', layoutId: 990001 });

    expect(await targetFor()).toMatchObject(KILTER);
    expect(await targetFor(moonBoard)).toMatchObject({ ...MOONBOARD, setAngleOnly: true });
    expect(await targetFor(gymBoard)).toBeNull();
    expect(await targetFor(`${PREFIX}unknown`)).toBeNull();
    expect(await targetFor(sprayWall)).toBeNull();

    await db.insert(schema.boardFollows).values({ userId: CLIMBER, boardUuid: gymBoard });
    expect(await targetFor(gymBoard)).toMatchObject({ boardType: 'tension', layoutId: 10 });

    await db.update(schema.userBoards).set({ deletedAt: new Date() }).where(eq(schema.userBoards.uuid, gymBoard));
    expect(await targetFor(gymBoard)).toBeNull();
  });

  it('drops a followed board once its owner makes it Only me', async () => {
    await boardOf('home', CLIMBER, KILTER);
    const gymBoard = await boardOf('gym', STRANGER, KILTER);
    await db.insert(schema.boardFollows).values({ userId: CLIMBER, boardUuid: gymBoard });
    expect(await targetFor(gymBoard)).not.toBeNull();
    await db
      .insert(schema.resourcePrivacy)
      .values({ kind: 'board', resourceId: gymBoard, ownerId: STRANGER, audience: 'only_me' });
    try {
      expect(await targetFor(gymBoard)).toBeNull();
    } finally {
      await db.delete(schema.resourcePrivacy).where(eq(schema.resourcePrivacy.resourceId, gymBoard));
    }
  });
});
