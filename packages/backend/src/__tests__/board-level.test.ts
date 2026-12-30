/**
 * A climber's level on a board, on the test Postgres: which sends are evidence, that a
 * pick goes first until it is cleared, and that nothing crosses from another board or
 * another climber. The lists on top are in board-level-lists.test.ts.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { withSerialPlan } from '@boardsesh/db/queries';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));

import { db } from '../db/client';
import { boardLevelMutations, boardLevelQueries } from '../graphql/resolvers/board/board-level';
import { levelForBoard } from '../services/board-level/level-for-board';
import {
  CLIMBER,
  KILTER,
  MOONBOARD,
  STRANGER,
  clearBoardLevelWorld,
  daysBefore,
  logSend as logSendOn,
  seedClimbers,
  signedIn,
  signedOut,
  type Send,
} from './helpers/board-level-world';

const NOW = new Date('2026-12-09T12:00:00Z');
const daysAgo = (days: number) => daysBefore(NOW, days);
const logSend = (send: Send) => logSendOn({ climbedAt: daysAgo(1), ...send });
const level = (board = KILTER) => withSerialPlan(db, (tx) => levelForBoard(CLIMBER, board, tx, NOW));

beforeEach(seedClimbers);
afterAll(clearBoardLevelWorld);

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

  it('takes a MoonBoard benchmark at the angle it was set at, and no plain catalogue grade', async () => {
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

describe('levelForBoard on a MoonBoard with crowd grades', () => {
  const onMoon = { boardType: 'moonboard', layoutId: 2, angle: 40 };

  it('counts a confirmed or provisional crowd grade, benchmark or not', async () => {
    await logSend({ ...onMoon, name: 'moon-provisional', grade: 18, confidence: 'provisional' });
    expect(await level(MOONBOARD)).toMatchObject({ source: 'BEST_SEND', bestDifficultyId: 18 });
    await logSend({ ...onMoon, name: 'moon-confirmed', grade: 20, stats: { displayDifficulty: 28 } });
    expect(await level(MOONBOARD)).toMatchObject({ bestDifficultyId: 20 });
  });

  it('takes the crowd grade of a benchmark over its catalogue grade, and leaves out an estimate', async () => {
    await logSend({
      ...onMoon,
      name: 'moon-both',
      grade: 19,
      stats: { displayDifficulty: 22, benchmarkDifficulty: 22 },
    });
    await logSend({ ...onMoon, name: 'moon-estimate', grade: 28, confidence: 'moonboard_angle_estimate' });
    expect(await level(MOONBOARD)).toMatchObject({ bestDifficultyId: 19 });
  });
});

describe('the level API', () => {
  const pick = (minGrade: number, maxGrade: number, board = KILTER, ctx = signedIn(CLIMBER)) =>
    boardLevelMutations.pickBoardLevel(null, { input: { ...board, minGrade, maxGrade } }, ctx);
  const clearPick = (board = KILTER, ctx = signedIn(CLIMBER)) => boardLevelMutations.clearBoardLevel(null, board, ctx);

  it('refuses a signed-out caller', async () => {
    await expect(boardLevelQueries.myBoardLevel(null, KILTER, signedOut)).rejects.toThrow('Authentication required');
    await expect(pick(18, 20, KILTER, signedOut)).rejects.toThrow('Authentication required');
    await expect(clearPick(KILTER, signedOut)).rejects.toThrow('Authentication required');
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

  it('keeps a pick over any send until it is cleared', async () => {
    // V8 = 24, 25. An old hard send does not move a climber who now picks V3 to V5.
    await logSend({ name: 'old-v8', grade: 24, climbedAt: daysAgo(400) });
    const fromSends = { source: 'BEST_SEND', bestGrade: 24 };
    expect(await boardLevelQueries.myBoardLevel(null, KILTER, signedIn(CLIMBER))).toMatchObject(fromSends);

    const picked = { ...KILTER, minGrade: 16, maxGrade: 21, source: 'PICKED', bestGrade: null };
    expect(await pick(16, 21)).toEqual(picked);
    await logSend({ name: 'new-v8', grade: 24 });
    expect(await boardLevelQueries.myBoardLevel(null, KILTER, signedIn(CLIMBER))).toEqual(picked);

    expect(await clearPick()).toMatchObject(fromSends);
    expect(await boardLevelQueries.myBoardLevel(null, KILTER, signedIn(CLIMBER))).toMatchObject(fromSends);
  });

  it('clears one board of one climber, and gives null when no send is left to go by', async () => {
    const homewall = { ...KILTER, layoutId: 8 };
    await pick(16, 21);
    await pick(16, 21, homewall);
    await pick(16, 21, KILTER, signedIn(STRANGER));

    expect(await clearPick()).toBeNull();
    expect(await clearPick()).toBeNull();
    expect(await boardLevelQueries.myBoardLevel(null, homewall, signedIn(CLIMBER))).toMatchObject({ source: 'PICKED' });
    expect(await boardLevelQueries.myBoardLevel(null, KILTER, signedIn(STRANGER))).toMatchObject({ source: 'PICKED' });
  });

  it('refuses a layout that does not exist, a spray wall, and grades the board does not have', async () => {
    await expect(pick(18, 20, { boardType: 'kilter', layoutId: 999 })).rejects.toThrow('Unknown board layout');
    await expect(pick(18, 20, { boardType: 'spray', layoutId: 1 })).rejects.toThrow('Unknown board layout');
    await expect(pick(20, 18)).rejects.toThrow('this board has');
    await expect(pick(18, 99)).rejects.toThrow('this board has');
  });
});
