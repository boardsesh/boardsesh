/**
 * The breaker of the nightly trending job (docs/data/trending.md): a layout and
 * window where too many climbs rise at once keeps its previous rows, goes stale
 * by itself, and holds back nothing else of its board type.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, like } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import { trendingBoardReadyCondition, trendingRowReadyCondition } from '@boardsesh/db/queries';
import { db } from '../db/client';
import {
  CLIMBERS,
  LAYOUT,
  NIGHT,
  PREFIX,
  insertAppCounts,
  insertClimb,
  insertTick,
  nightAfter,
  noonBefore,
  resetTrendingFixture,
  run,
  runMark,
  seedSteadyBoard,
  syncCount,
  trending,
  uuidOf,
  weekly,
} from './helpers/climb-trending-fixture';

const { boardClimbTrending, boardClimbTrendingRuns } = dbSchema;
const BOARD = 'moonboard';
const OTHER_LAYOUT = 12;
const CROWD = `${PREFIX}crowd-`;

/** In the 28-day window only, and in both, for the nights these tests run. */
const WEEKS_AGO = [15, 16, 17];
const THIS_WEEK = [1, 2, 3];

/** More rising climbs on one layout than the breaker allows, each with a climber per day in `daysAgo`. */
async function seedCrowd(layoutId: number, daysAgo: number[]): Promise<void> {
  const climbUuids = Array.from({ length: 201 }, (_, index) => `${CROWD}${layoutId}-${index}`);
  await db.insert(dbSchema.boardClimbs).values(
    climbUuids.map((uuid) => ({
      uuid,
      boardType: BOARD,
      layoutId,
      name: uuid,
      frames: '',
      framesCount: 1,
      isDraft: false,
      isListed: true,
      createdAt: '2025-03-01 10:00:00.000000',
    })),
  );
  await db.insert(dbSchema.boardseshTicks).values(
    climbUuids.flatMap((climbUuid) =>
      daysAgo.map((days, index) => ({
        uuid: randomUUID(),
        userId: CLIMBERS[index],
        boardType: BOARD,
        climbUuid,
        angle: 40,
        status: 'send' as const,
        climbedAt: noonBefore(days),
      })),
    ),
  );
}

/** The stored rows as `layout/window climb: climbers, nights after the first`. */
async function storedRows(): Promise<string[]> {
  const rows = await db.select().from(boardClimbTrending).where(eq(boardClimbTrending.boardType, BOARD));
  return rows
    .map(({ layoutId, windowDays, climbUuid, climbers, computedAt }) => {
      const nights = (computedAt.getTime() - NIGHT.getTime()) / 86_400_000;
      return `${layoutId}/${windowDays} ${climbUuid.slice(PREFIX.length)}: ${climbers}, night ${nights}`;
    })
    .sort();
}

/** The layouts and windows a reader may show at `now`. */
async function shownLists(now: Date): Promise<string[]> {
  const rows = await db
    .selectDistinct({ layoutId: boardClimbTrending.layoutId, windowDays: boardClimbTrending.windowDays })
    .from(boardClimbTrending)
    .innerJoin(boardClimbTrendingRuns, eq(boardClimbTrendingRuns.boardType, boardClimbTrending.boardType))
    .where(and(eq(boardClimbTrending.boardType, BOARD), trendingRowReadyCondition(now)));
  return rows.map(({ layoutId, windowDays }) => `${layoutId}/${windowDays}`).sort();
}

beforeEach(async () => {
  await resetTrendingFixture();
  for (const layoutId of [LAYOUT, OTHER_LAYOUT]) {
    await insertClimb(BOARD, `usual-${layoutId}`, { layoutId });
    for (let week = 0; week < 12; week += 1) {
      await insertTick(BOARD, `usual-${layoutId}`, CLIMBERS[0], week * 7 + 2);
      await insertTick(BOARD, `usual-${layoutId}`, CLIMBERS[1], week * 7 + 4);
    }
    await insertClimb(BOARD, `riser-${layoutId}`, { layoutId });
    for (const days of THIS_WEEK) {
      await insertTick(BOARD, `riser-${layoutId}`, CLIMBERS[days], days);
    }
  }
});

describe('on the second night', () => {
  beforeEach(async () => {
    await run(BOARD);
    // One more climber on each, and a climb that stopped rising on both layouts.
    for (const layoutId of [LAYOUT, OTHER_LAYOUT]) {
      await insertTick(BOARD, `riser-${layoutId}`, CLIMBERS[4], 2);
      await db.insert(boardClimbTrending).values(
        [7, 28].map((windowDays) => ({
          boardType: BOARD,
          layoutId,
          windowDays,
          climbUuid: uuidOf(`gone-${layoutId}`),
          climbers: 9,
          expected: 1,
          source: 'boardsesh' as const,
          sends: 9,
          days: 3,
          topAngle: 40,
          computedAt: NIGHT,
        })),
      );
    }
  });

  const replaced = (layoutId: number, windowDays: number) => [
    `${layoutId}/${windowDays} riser-${layoutId}: 4, night 1`,
  ];
  const kept = (layoutId: number, windowDays: number) => [
    `${layoutId}/${windowDays} gone-${layoutId}: 9, night 0`,
    `${layoutId}/${windowDays} riser-${layoutId}: 3, night 0`,
  ];

  it('replaces every list when nothing trips', async () => {
    const warn = vi.fn();
    const result = await run(BOARD, nightAfter(1), { log: { info: () => {}, warn } });

    expect(result).toMatchObject({ heldBack: [], written: 4, removed: 4 });
    expect(await storedRows()).toEqual([
      ...replaced(LAYOUT, 28),
      ...replaced(LAYOUT, 7),
      ...replaced(OTHER_LAYOUT, 28),
      ...replaced(OTHER_LAYOUT, 7),
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps the previous rows of the one list that tripped, and stores the rest', async () => {
    await seedCrowd(LAYOUT, WEEKS_AGO);
    const warn = vi.fn();
    const result = await run(BOARD, nightAfter(1), { log: { info: () => {}, warn } });

    expect(result).toMatchObject({
      heldBack: [{ layoutId: LAYOUT, windowDays: 28, rising: 202, limit: 200 }],
      written: 3,
      removed: 3,
    });
    expect(await storedRows()).toEqual([
      ...kept(LAYOUT, 28),
      ...replaced(LAYOUT, 7),
      ...replaced(OTHER_LAYOUT, 28),
      ...replaced(OTHER_LAYOUT, 7),
    ]);
    expect((await runMark(BOARD)).computedAt).toEqual(nightAfter(1));
    expect(warn.mock.calls).toEqual([
      [
        '[trending] moonboard: breaker tripped, keeping the previous rows of ' +
          'layout 11, 28 days: 202 rising, limit 200. Stored 3 rows on its other layouts and windows',
      ],
    ]);
  });

  it('holds back each list that tripped, across layouts and windows', async () => {
    await seedCrowd(LAYOUT, THIS_WEEK);
    await seedCrowd(OTHER_LAYOUT, WEEKS_AGO);
    const warn = vi.fn();
    const result = await run(BOARD, nightAfter(1), { log: { info: () => {}, warn } });

    expect(result).toMatchObject({ written: 1, removed: 1 });
    expect(await storedRows()).toEqual([
      ...kept(LAYOUT, 28),
      ...kept(LAYOUT, 7),
      ...kept(OTHER_LAYOUT, 28),
      ...replaced(OTHER_LAYOUT, 7),
    ]);
    for (const list of ['layout 11, 7 days', 'layout 11, 28 days', 'layout 12, 28 days']) {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(list));
    }
  });
});

it('holds back only the layout that tripped on a board with app counts', async () => {
  await seedSteadyBoard();
  await insertClimb('tension', 'riser');
  await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
  await insertClimb('tension', 'other-steady', { layoutId: OTHER_LAYOUT });
  await insertAppCounts('tension', 'other-steady', weekly(100, 4, 4));
  await insertClimb('tension', 'other-riser', { layoutId: OTHER_LAYOUT });
  await insertAppCounts('tension', 'other-riser', weekly(20, 1, 12));
  const crowd = Array.from({ length: 201 }, (_, index) => `app-crowd-${index}`);
  for (const name of crowd) {
    await insertClimb('tension', name);
    await insertAppCounts('tension', name, weekly(20, 0, 0));
  }
  await run('tension');
  const before = [...(await trending('tension', 7)), ...(await trending('tension', 28))];
  expect(before.map(({ climb, source }) => [climb, source])).toEqual([
    ['other-riser', 'app'],
    ['riser', 'app'],
    ['other-riser', 'app'],
    ['riser', 'app'],
  ]);

  for (const name of crowd) {
    await syncCount('tension', name, 45, { night: nightAfter(1) });
  }
  const result = await run('tension', nightAfter(1));

  expect(result).toMatchObject({ recorded: 201, written: 2, removed: 0 });
  expect(result.heldBack.map(({ layoutId, windowDays }) => [layoutId, windowDays])).toEqual([
    [LAYOUT, 7],
    [LAYOUT, 28],
  ]);
  const stored = await db.select().from(boardClimbTrending).where(eq(boardClimbTrending.boardType, 'tension'));
  expect(stored).toHaveLength(4);
  for (const { layoutId, computedAt } of stored) {
    expect(computedAt).toEqual(layoutId === LAYOUT ? NIGHT : nightAfter(1));
  }
  expect([...(await trending('tension', 7)), ...(await trending('tension', 28))]).toEqual(before);
  expect((await runMark('tension')).computedAt).toEqual(nightAfter(1));
});

it('stores the other lists when a first run trips', async () => {
  await seedCrowd(LAYOUT, WEEKS_AGO);
  await run(BOARD);
  expect(await storedRows()).toEqual([
    '11/7 riser-11: 3, night 0',
    '12/28 riser-12: 3, night 0',
    '12/7 riser-12: 3, night 0',
  ]);
});

it('hides a list that keeps tripping after 48 hours, and shows it again once it passes', async () => {
  await run(BOARD);
  await seedCrowd(LAYOUT, WEEKS_AGO);
  await run(BOARD, nightAfter(1));
  await run(BOARD, nightAfter(2));
  const others = ['11/7', '12/28', '12/7'];
  expect(await shownLists(nightAfter(2))).toEqual(['11/28', ...others]);
  expect(await shownLists(nightAfter(2.1))).toEqual(others);
  expect(
    await db
      .select()
      .from(boardClimbTrendingRuns)
      .where(trendingBoardReadyCondition(nightAfter(2.1))),
  ).toHaveLength(1);

  await db.delete(dbSchema.boardseshTicks).where(like(dbSchema.boardseshTicks.climbUuid, `${CROWD}%`));
  await run(BOARD, nightAfter(3));
  expect(await shownLists(nightAfter(3.1))).toEqual(['11/28', ...others]);
});
