/**
 * What must NOT make a climb rise in the nightly trending job
 * (docs/data/trending.md): one person, one evening, a young climb climbed at a
 * steady rate, a merge, a repair, a hole in the counts. The rule itself is
 * covered in climb-trending.test.ts, the breaker in climb-trending-breaker.test.ts.
 */
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import { trendingBoardReadyCondition, trendingRowReadyCondition } from '@boardsesh/db/queries';
import { db } from '../db/client';
import {
  CLIMBERS,
  LAYOUT,
  NIGHT,
  PRIVATE_CLIMBER,
  SETTER,
  STEADY,
  insertAppCounts,
  insertClimb,
  insertHistory,
  insertTick,
  nightAfter,
  noonBefore,
  resetTrendingFixture,
  run,
  runMark,
  seedSteadyBoard,
  seedUsualWeeks,
  syncCount,
  trending,
  trendingNames,
  uuidOf,
  weekly,
} from './helpers/climb-trending-fixture';

beforeEach(resetTrendingFixture);

async function gainsOf(name: string): Promise<number[]> {
  const rows = await db
    .select({ gained: dbSchema.boardClimbAscentDays.gained })
    .from(dbSchema.boardClimbAscentDays)
    .where(eq(dbSchema.boardClimbAscentDays.climbUuid, uuidOf(name)))
    .orderBy(dbSchema.boardClimbAscentDays.day);
  return rows.map((row) => row.gained);
}

/** A climb with 5 old ascents per angle, then `gains` at that angle, by days before the night. */
async function seedGains(name: string, gains: Array<{ angle: number; daysAgo: number; gained: number }>) {
  for (const angle of new Set(gains.map((gain) => gain.angle))) {
    await insertHistory('tension', name, [{ daysAgo: 91, count: 5 }], angle);
    let count = 5;
    for (const { daysAgo, gained } of gains.filter((gain) => gain.angle === angle)) {
      count += gained;
      if (daysAgo > 0) {
        await insertHistory('tension', name, [{ daysAgo, count }], angle);
      }
    }
    await syncCount('tension', name, count, { angle });
  }
}

describe('small app counts', () => {
  beforeEach(async () => {
    await seedSteadyBoard();
    await seedUsualWeeks('tension');
    await insertClimb('tension', 'riser', { userId: SETTER });
  });

  it('counts several climbers on two days', async () => {
    await seedGains('riser', [
      { angle: 40, daysAgo: 3, gained: 2 },
      { angle: 40, daysAgo: 0, gained: 2 },
    ]);
    await run('tension');
    expect(await trending('tension')).toMatchObject([{ climb: 'riser', source: 'app', climbers: 4 }]);
  });

  it('asks for 5 over 28 days, and still for 3 over 7', async () => {
    for (const count of [4, 5]) {
      await insertClimb('tension', `month-app-${count}`);
      await seedGains(`month-app-${count}`, [
        { angle: 40, daysAgo: 20, gained: 2 },
        { angle: 40, daysAgo: 13, gained: count - 2 },
      ]);
      await insertClimb('tension', `month-ours-${count}`);
      for (const [index, climber] of CLIMBERS.slice(0, count).entries()) {
        await insertTick('tension', `month-ours-${count}`, climber, 12 + index);
      }
    }
    await seedGains('riser', [
      { angle: 40, daysAgo: 3, gained: 2 },
      { angle: 40, daysAgo: 0, gained: 1 },
    ]);
    await run('tension');
    expect(await trending('tension', 7)).toMatchObject([{ climb: 'riser', climbers: 3 }]);
    expect(await trending('tension', 28)).toMatchObject([
      { climb: 'month-app-5', source: 'app', climbers: 5 },
      { climb: 'month-ours-5', source: 'boardsesh', climbers: 5 },
    ]);
  });

  it('does not take one evening for a trend, whichever count is larger', async () => {
    for (const climber of CLIMBERS) {
      await insertTick('tension', 'riser', climber, 1);
    }
    await seedGains('riser', [{ angle: 40, daysAgo: 0, gained: CLIMBERS.length }]);
    // A send that reached the app counts twice, so there the app count wins.
    await insertClimb('tension', 'counted-twice');
    for (const climber of CLIMBERS) {
      await insertTick('tension', 'counted-twice', climber, 1);
    }
    await seedGains('counted-twice', [{ angle: 40, daysAgo: 0, gained: CLIMBERS.length + 2 }]);
    await run('tension');
    expect(await trendingNames('tension')).toEqual([]);
  });

  it.each([
    ['the setter at three angles', SETTER, [40, 45, 50], 1],
    ['a private climber at three angles', PRIVATE_CLIMBER, [40, 45, 50], 1],
    ['one climber at three angles', CLIMBERS[0], [40, 45, 50], 1],
    ['one climber whose sends count twice', CLIMBERS[0], [40, 45, 50], 2],
  ])('is not moved by %s', async (_label, climber, angles, countedPerSend) => {
    for (const [index, angle] of angles.entries()) {
      await insertTick('tension', 'riser', climber, index + 1, { angle });
    }
    await seedGains(
      'riser',
      angles.map((angle, index) => ({ angle, daysAgo: index, gained: countedPerSend })),
    );
    await run('tension');
    expect(await trendingNames('tension')).toEqual([]);
    expect(await trendingNames('tension', 28)).toEqual([]);
  });
});

it('does not split an evening at midnight UTC into two days', async () => {
  await seedUsualWeeks();
  await insertClimb('moonboard', 'late-session');
  await insertClimb('moonboard', 'next-evening');
  for (const [index, climber] of CLIMBERS.slice(0, 4).entries()) {
    const lateSession = new Date(Date.UTC(2026, 9, 25, 22 + index)).toISOString();
    await insertTick('moonboard', 'late-session', climber, 0, { climbedAt: lateSession });
    await insertTick('moonboard', 'next-evening', climber, index < 2 ? 3 : 2);
  }
  await run('moonboard');
  expect(await trendingNames('moonboard')).toEqual(['next-evening']);
});

it('expects more of a climb that was only there for part of the baseline', async () => {
  await seedSteadyBoard();
  const steadySince = (weeks: number) =>
    Array.from({ length: weeks }, (_, index) => ({ daysAgo: (weeks - index) * 7, count: 5 + index * 7 }));
  for (const [name, weeks, daysOld] of [
    ['steady-35-days', 5, 35],
    ['steady-50-days', 7, 50],
  ] as const) {
    await insertClimb('tension', name, { createdAt: noonBefore(daysOld) });
    await insertHistory('tension', name, steadySince(weeks));
    await syncCount('tension', name, 5 + weeks * 7);
  }
  // As old as the second one, but its last four weeks really are busier.
  await insertClimb('tension', 'riser-50-days', { createdAt: noonBefore(50) });
  await insertHistory('tension', 'riser-50-days', [
    { daysAgo: 49, count: 5 },
    { daysAgo: 42, count: 7 },
    { daysAgo: 35, count: 9 },
    { daysAgo: 14, count: 30 },
  ]);
  await syncCount('tension', 'riser-50-days', 60);

  await run('tension');

  expect(await trendingNames('tension', 28)).toEqual(['riser-50-days']);
  expect(await trendingNames('tension', 7)).not.toContain('steady-35-days');
});

describe('counts that move without climbing', () => {
  it('ignores a merge, a repair and a dip that recovers', async () => {
    await seedSteadyBoard();
    for (const name of ['merged', 'repaired', 'dipped']) {
      await insertClimb('tension', name);
    }
    await insertAppCounts('tension', 'merged', weekly(100, 0, 40));
    await db.insert(dbSchema.boardClimbAliases).values({
      boardType: 'tension',
      aliasUuid: uuidOf('duplicate'),
      canonicalUuid: uuidOf('merged'),
      source: 'aurora',
      firstSeenAt: new Date(noonBefore(2)),
    });
    await insertAppCounts('tension', 'repaired', weekly(100, 0, 900));
    await insertAppCounts('tension', 'dipped', [...weekly(100, 0, 0).slice(0, -3), 60, 60, 100]);

    await run('tension');

    expect(await trendingNames('tension')).toEqual([]);
    expect(await trendingNames('tension', 28)).toEqual([]);
    expect(await gainsOf('merged')).toEqual([0, 0]);
    expect(await gainsOf('repaired')).toEqual([0, 0]);
    expect(await gainsOf('dipped')).toEqual([0, 0, 0]);
  });
});

describe('holes in the app counts', () => {
  it('goes back to our logs after a long pause, and starts the nightly count again', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
    await run('tension');
    expect(await trendingNames('tension')).toEqual(['riser']);
    expect(await runMark('tension')).toMatchObject({ dailySince: '2026-10-28' });

    // The sync stopped: the job still runs, but has nothing to record.
    await run('tension', nightAfter(10));
    expect((await runMark('tension')).dailySince).toBe('2026-10-28');

    const resumed = nightAfter(20);
    for (const name of STEADY) {
      await syncCount('tension', name, 164, { night: resumed });
    }
    await syncCount('tension', 'riser', 90, { night: resumed });
    const warn = vi.fn();
    const result = await run('tension', resumed, { log: { info: () => {}, warn } });

    expect(result.recorded).toBe(STEADY.length + 1);
    expect(await trendingNames('tension')).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('hole of 20 days'));
    expect(await runMark('tension')).toMatchObject({ dailySince: '2026-11-17', computedAt: resumed });
  });

  it('asks for 3 climbers over 28 days, not 5, when a hole puts an app-count board back on our logs', async () => {
    await insertClimb('tension', 'steady');
    // Nothing recorded between 77 and 49 days ago: inside the 28-day window's baseline only.
    await insertHistory(
      'tension',
      'steady',
      [91, 84, 77, 49, 42, 35, 28, 21, 14, 7].map((daysAgo) => ({ daysAgo, count: 200 - daysAgo })),
    );
    await syncCount('tension', 'steady', 200);
    await seedUsualWeeks('tension');
    for (const count of [2, 3]) {
      await insertClimb('tension', `ours-${count}`);
      for (const [index, climber] of CLIMBERS.slice(0, count).entries()) {
        await insertTick('tension', `ours-${count}`, climber, 12 + index);
      }
    }
    const warn = vi.fn();
    await run('tension', NIGHT, { log: { info: () => {}, warn } });

    expect(warn.mock.calls).toEqual([[expect.stringContaining('hole of 28 days for the 28-day window')]]);
    expect(await trending('tension', 28)).toMatchObject([{ climb: 'ours-3', source: 'boardsesh', climbers: 3 }]);
  });

  it('never records a board the manufacturer does not sync', async () => {
    await insertClimb('touchstone', 'ours');
    await db
      .insert(dbSchema.boardClimbStats)
      .values({ boardType: 'touchstone', climbUuid: uuidOf('ours'), angle: 40, ascensionistCount: 9 });
    await insertHistory('touchstone', 'ours', [{ daysAgo: 7, count: 2 }]);

    expect(await run('touchstone')).toMatchObject({ recorded: 0 });
    expect(await runMark('touchstone')).toMatchObject({ statsUpdatedThrough: null, computedAt: NIGHT });
  });
});

it('tells readers when a board and its app rows can be shown', async () => {
  const { boardClimbTrending, boardClimbTrendingRuns } = dbSchema;
  await db
    .insert(boardClimbTrendingRuns)
    .values({ boardType: 'tension', computedAt: NIGHT, dailySince: '2026-10-23', statsUpdatedThrough: null });
  await db.insert(boardClimbTrending).values(
    (['app', 'boardsesh'] as const).map((source) => ({
      boardType: 'tension',
      layoutId: LAYOUT,
      windowDays: 7,
      climbUuid: uuidOf(source),
      climbers: 9,
      expected: 1,
      source,
      sends: 9,
      days: 2,
      topAngle: 40,
      computedAt: NIGHT,
    })),
  );
  const readyBoards = async (now: Date) =>
    (await db.select().from(boardClimbTrendingRuns).where(trendingBoardReadyCondition(now))).length;
  const readySources = async (now: Date) =>
    (
      await db
        .select({ source: boardClimbTrending.source })
        .from(boardClimbTrending)
        .innerJoin(boardClimbTrendingRuns, eq(boardClimbTrendingRuns.boardType, boardClimbTrending.boardType))
        .where(and(eq(boardClimbTrending.boardType, 'tension'), trendingRowReadyCondition(now)))
        .orderBy(boardClimbTrending.source)
    ).map((row) => row.source);

  // The sixth night since 23 October, then the seventh.
  expect(await readySources(NIGHT)).toEqual(['boardsesh']);
  expect(await readySources(nightAfter(1))).toEqual(['app', 'boardsesh']);
  expect(await readyBoards(nightAfter(2))).toBe(1);
  expect(await readyBoards(nightAfter(2.1))).toBe(0);
  expect(await readySources(nightAfter(2.1))).toEqual([]);

  await db.update(boardClimbTrendingRuns).set({ computedAt: null });
  expect(await readyBoards(NIGHT)).toBe(0);
});
