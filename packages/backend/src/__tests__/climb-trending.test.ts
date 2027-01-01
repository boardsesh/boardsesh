/**
 * The nightly trending job (`runRefreshClimbTrending`, docs/data/trending.md)
 * against the test Postgres: which climbs come out as rising from the app
 * counts and from our own logs, what is left out, and what a second run writes.
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import { TRENDING_BOARDS, type JobTransact } from '@boardsesh/db/jobs';
import { db } from '../db/client';
import { deleteClimbReferenceRows } from '../graphql/resolvers/climbs/climb-cleanup';
import {
  CLIMBERS,
  LAYOUT,
  NIGHT,
  PRIVATE_CLIMBER,
  SETTER,
  STEADY,
  insertAppCounts,
  insertClimb,
  insertTick,
  nightAfter,
  recordVersions,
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

describe('trending from the app counts', () => {
  it('finds the climb that rose against its board, from the weekly history on the first night', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 9));
    await insertAppCounts('tension', 'riser', weekly(5, 0, 3), 50);

    expect(await runMark('tension')).toBeUndefined();
    const result = await run('tension');

    // Board: 40 + 12 ascents this week, 160 + 4 over the 4 weeks before.
    expect(await trending('tension')).toEqual([
      {
        climb: 'riser',
        layoutId: LAYOUT,
        climbers: 12,
        expected: 1.27,
        source: 'app',
        sends: 12,
        days: 0,
        topAngle: 40,
      },
    ]);
    expect(result.rising).toEqual({ 7: 1, 28: 1 });
    expect(await runMark('tension')).toMatchObject({ computedAt: NIGHT });
  });

  it('leaves out new, hidden, unlisted and draft climbs, and one that reached the catalogue late', async () => {
    await seedSteadyBoard();
    const leftOut = {
      'set-last-week': { createdAt: '2026-10-20 09:00:00.000000' },
      'published-last-week': { publishedAt: '2026-10-20T09:00:00.000Z' },
      hidden: { isHidden: true },
      unlisted: { isListed: false },
      draft: { isDraft: true },
    };
    for (const [name, overrides] of Object.entries(leftOut)) {
      await insertClimb('tension', name, overrides);
      await insertAppCounts('tension', name, weekly(5, 0, 20));
    }
    // Exactly 30 days old: no longer new.
    await insertClimb('tension', 'month-old', { createdAt: '2026-09-28 09:00:00.000000' });
    await insertAppCounts('tension', 'month-old', weekly(5, 0, 20));
    await insertClimb('tension', 'late-arrival');
    await insertAppCounts('tension', 'late-arrival', [500]);

    await run('tension');

    expect(await trendingNames('tension')).toEqual(['month-old']);
  });

  it('flags nothing when the whole board has a busy week, and still marks the board computed', async () => {
    await seedSteadyBoard(40);

    await run('tension');

    expect(await trendingNames('tension')).toEqual([]);
    expect((await runMark('tension')).computedAt).toEqual(NIGHT);
  });

  it('records nothing and gives the same rows on a second run of the same night', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
    await run('tension');
    const before = await trending('tension');
    const recordedBefore = await recordVersions();

    const again = await run('tension', new Date('2026-10-28T09:00:00Z'));

    expect(again).toMatchObject({ recorded: 0, written: 2, removed: 0 });
    expect(await trending('tension')).toEqual(before);
    expect(await recordVersions()).toEqual(recordedBefore);
  });

  it('records only the counts that changed the next night, and drops a climb that stopped rising', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
    await run('tension');

    await syncCount('tension', 'steady-0', 155, { night: nightAfter(1) });
    expect((await run('tension', nightAfter(1))).recorded).toBe(1);
    // A second count on the same day replaces the first.
    await syncCount('tension', 'steady-0', 153, { night: nightAfter(1) });
    expect((await run('tension', nightAfter(1))).recorded).toBe(1);
    const days = await db
      .select({
        day: dbSchema.boardClimbAscentDays.day,
        ascents: dbSchema.boardClimbAscentDays.ascensionistCount,
        gained: dbSchema.boardClimbAscentDays.gained,
      })
      .from(dbSchema.boardClimbAscentDays)
      .where(eq(dbSchema.boardClimbAscentDays.climbUuid, uuidOf('steady-0')))
      .orderBy(dbSchema.boardClimbAscentDays.day);
    expect(days.slice(-2)).toEqual([
      { day: '2026-10-28', ascents: 152, gained: 4 },
      { day: '2026-10-29', ascents: 153, gained: 1 },
    ]);

    // A week on, the rise is behind the window.
    await syncCount('tension', 'steady-0', 157, { night: nightAfter(8) });
    const result = await run('tension', nightAfter(8));
    expect(result.removed).toBeGreaterThan(0);
    expect(await trendingNames('tension')).toEqual([]);
  });

  it('goes with a climb that is deleted', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
    await run('tension');

    await db.transaction((tx) => deleteClimbReferenceRows(tx, 'tension', uuidOf('riser')));

    expect(await trendingNames('tension')).toEqual([]);
    const { boardClimbAscentDays } = dbSchema;
    const left = await db.selectDistinct({ climbUuid: boardClimbAscentDays.climbUuid }).from(boardClimbAscentDays);
    expect(left).toHaveLength(STEADY.length);
  });

  it('prunes old days on a Sunday but keeps the newest count of every climb', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'quiet');
    await insertAppCounts('tension', 'quiet', weekly(7, 0, 0));
    await run('tension');

    // Sunday 7 March 2027: every seeded day is out of reach.
    await run('tension', new Date('2027-03-07T06:50:00Z'));

    const kept = await db
      .select({
        climbUuid: dbSchema.boardClimbAscentDays.climbUuid,
        ascents: dbSchema.boardClimbAscentDays.ascensionistCount,
      })
      .from(dbSchema.boardClimbAscentDays);
    expect(kept).toHaveLength(STEADY.length + 1);
    expect(kept).toContainEqual({ climbUuid: uuidOf('quiet'), ascents: 7 });
    expect(kept).toContainEqual({ climbUuid: uuidOf('steady-0'), ascents: 152 });
  });

  it('resumes a backfill that was cut off and ends with the same rows', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
    const stopped = new AbortController();
    let batches = 0;
    const transact: JobTransact = async (callback) => {
      const result = await db.transaction((transaction) => callback(transaction));
      batches += 1;
      if (batches === 5) {
        stopped.abort();
      }
      return result;
    };
    await expect(run('tension', NIGHT, { transact, signal: stopped.signal })).rejects.toThrow();
    expect(await runMark('tension')).toBeUndefined();

    await run('tension');

    expect(await trending('tension')).toMatchObject([{ climb: 'riser', climbers: 12, expected: 1.27 }]);
  });

  it('does not use app counts whose record is younger than the baseline', async () => {
    for (const name of STEADY) {
      await insertClimb('tension', name);
      await insertAppCounts('tension', name, [100, 104, 108]);
    }
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', [20, 20, 40]);

    await run('tension');

    expect(await trendingNames('tension')).toEqual([]);
  });
});

describe('trending from our own logs', () => {
  it('uses logs, not the app count, on MoonBoard', async () => {
    await seedUsualWeeks();
    await insertClimb('moonboard', 'riser');
    await insertTick('moonboard', 'riser', CLIMBERS[0], 1);
    await insertTick('moonboard', 'riser', CLIMBERS[1], 3, { origin: 'moonboard_import' });
    await insertTick('moonboard', 'riser', CLIMBERS[2], 3, { angle: 25, status: 'attempt' });
    await insertTick('moonboard', 'riser', CLIMBERS[2], 7);
    // A catalogue import adds months of repeats at once.
    await insertClimb('moonboard', 'imported-jump');
    await insertAppCounts('moonboard', 'imported-jump', weekly(5, 0, 900));

    await run('moonboard');

    expect(await trending('moonboard')).toEqual([
      {
        climb: 'riser',
        layoutId: LAYOUT,
        climbers: 3,
        expected: 0,
        source: 'boardsesh',
        sends: 3,
        days: 3,
        topAngle: 40,
      },
    ]);
    expect(await db.select().from(dbSchema.boardClimbAscentDays)).toEqual([]);
  });

  it("leaves out the setter's own logs, private logs and a crowd from one evening", async () => {
    await seedUsualWeeks();
    await insertClimb('moonboard', 'setter-counted', { userId: SETTER });
    await insertClimb('moonboard', 'private-counted');
    await insertClimb('moonboard', 'one-evening');
    for (const name of ['setter-counted', 'private-counted']) {
      await insertTick('moonboard', name, CLIMBERS[0], 1);
      await insertTick('moonboard', name, CLIMBERS[1], 2);
    }
    await insertTick('moonboard', 'setter-counted', SETTER, 3);
    await insertTick('moonboard', 'private-counted', PRIVATE_CLIMBER, 3);
    const onlyMe = await insertTick('moonboard', 'private-counted', CLIMBERS[2], 3);
    await db
      .insert(dbSchema.contentPrivacy)
      .values({ entityType: 'tick', entityId: onlyMe, ownerId: CLIMBERS[2], audience: 'only_me' });
    for (const climber of CLIMBERS) {
      await insertTick('moonboard', 'one-evening', climber, 2);
    }

    await run('moonboard');

    expect(await trendingNames('moonboard')).toEqual([]);
  });

  it('counts a log on a folded climb for the climb it was folded into', async () => {
    await seedUsualWeeks();
    await insertClimb('moonboard', 'canonical');
    await db.insert(dbSchema.boardClimbAliases).values({
      boardType: 'moonboard',
      aliasUuid: uuidOf('folded'),
      canonicalUuid: uuidOf('canonical'),
      source: 'backfill',
    });
    await insertTick('moonboard', 'canonical', CLIMBERS[0], 1);
    await insertTick('moonboard', 'folded', CLIMBERS[1], 2);
    await insertTick('moonboard', 'folded', CLIMBERS[2], 3);

    await run('moonboard');

    expect(await trending('moonboard')).toMatchObject([{ climb: 'canonical', climbers: 3 }]);
  });

  it('needs only 3 climbers over 28 days on a board without app counts', async () => {
    await seedUsualWeeks();
    await insertClimb('moonboard', 'slow');
    for (const [index, climber] of CLIMBERS.slice(0, 3).entries()) {
      await insertTick('moonboard', 'slow', climber, index * 7 + 1);
    }

    await run('moonboard');

    expect(await trending('moonboard', 28)).toMatchObject([{ climb: 'slow', climbers: 3 }]);
  });

  it('catches a slow rise over 28 days that no single week shows', async () => {
    await seedUsualWeeks();
    await insertClimb('moonboard', 'slow');
    for (const [index, climber] of CLIMBERS.slice(0, 4).entries()) {
      await insertTick('moonboard', 'slow', climber, index * 7 + 1);
    }

    await run('moonboard');

    expect(await trendingNames('moonboard', 7)).toEqual([]);
    expect(await trending('moonboard', 28)).toMatchObject([{ climb: 'slow', climbers: 4, days: 4 }]);
  });

  it('takes the larger count when the apps saw fewer climbers than we did', async () => {
    await insertClimb('tension', 'usual');
    await insertAppCounts('tension', 'usual', weekly(100, 4, 4));
    await insertClimb('tension', 'logged-here');
    await insertAppCounts('tension', 'logged-here', weekly(10, 0, 1));
    for (const daysAgo of [10, 17, 24]) {
      await insertTick('tension', 'usual', CLIMBERS[0], daysAgo);
    }
    for (const [index, climber] of CLIMBERS.slice(0, 4).entries()) {
      await insertTick('tension', 'logged-here', climber, index + 1);
    }

    await run('tension');

    expect(await trending('tension')).toMatchObject([{ climb: 'logged-here', source: 'boardsesh', climbers: 4 }]);
  });

  it('never computes a spray wall', () => {
    expect(TRENDING_BOARDS).not.toContain('spray');
    expect(TRENDING_BOARDS).toContain('moonboard');
  });
});
