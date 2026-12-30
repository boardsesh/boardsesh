/**
 * The nightly trending job (`runRefreshClimbTrending`, docs/data/trending.md)
 * against the test Postgres: which climbs come out as rising from the app
 * counts and from our own logs, what is left out, and what a second run writes.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import { runRefreshClimbTrending, TRENDING_BOARDS, type JobTransact } from '@boardsesh/db/jobs';
import type { BoardName } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { deleteClimbReferenceRows } from '../graphql/resolvers/climbs/climb-cleanup';

const PREFIX = 'climb-trending-';
const NIGHT = new Date('2026-12-30T06:50:00Z');
const LAYOUT = 11;
const STEADY = Array.from({ length: 10 }, (_, index) => `steady-${index}`);
const CLIMBERS = Array.from({ length: 6 }, (_, index) => `${PREFIX}climber-${index}`);
const PRIVATE_CLIMBER = `${PREFIX}private`;
const SETTER = `${PREFIX}setter`;

const silentLog = { info: () => {}, warn: () => {} };

function uuidOf(name: string): string {
  return `${PREFIX}${name}`;
}

/** `days` before the night's UTC day, at noon. */
function noonBefore(days: number): string {
  return new Date(Date.UTC(2026, 11, 30 - days, 12)).toISOString();
}

function nightAfter(days: number): Date {
  return new Date(NIGHT.getTime() + days * 86_400_000);
}

function run(board: BoardName, now = NIGHT, overrides: { transact?: JobTransact; signal?: AbortSignal } = {}) {
  return runRefreshClimbTrending({
    db,
    signal: new AbortController().signal,
    log: silentLog,
    now,
    boards: [board],
    ...overrides,
  }).then(([result]) => result);
}

async function insertClimb(
  boardType: BoardName,
  name: string,
  overrides: Partial<typeof dbSchema.boardClimbs.$inferInsert> = {},
): Promise<void> {
  await db.insert(dbSchema.boardClimbs).values({
    uuid: uuidOf(name),
    boardType,
    layoutId: LAYOUT,
    name,
    frames: '',
    framesCount: 1,
    isDraft: false,
    isListed: true,
    createdAt: '2025-03-01 10:00:00.000000',
    ...overrides,
  });
}

/** Weekly snapshots of `counts` (oldest first, the last one a week before the night), then today's stats. */
async function insertAppCounts(boardType: BoardName, name: string, counts: number[], angle = 40): Promise<void> {
  const history = counts.slice(0, -1);
  if (history.length > 0) {
    await db.insert(dbSchema.boardClimbStatsHistory).values(
      history.flatMap((ascensionistCount, index) =>
        // Like the real snapshot, which skips climbs with no ascents.
        ascensionistCount > 0
          ? [
              {
                boardType,
                climbUuid: uuidOf(name),
                angle,
                ascensionistCount,
                createdAt: noonBefore((history.length - index) * 7),
              },
            ]
          : [],
      ),
    );
  }
  await db
    .insert(dbSchema.boardClimbStats)
    .values({ boardType, climbUuid: uuidOf(name), angle, ascensionistCount: counts.at(-1) });
}

/** Thirteen weekly snapshots and today: `start`, then `usual` more each week, then `lastWeek` more. */
function weekly(start: number, usual: number, lastWeek: number): number[] {
  const history = Array.from({ length: 13 }, (_, week) => start + week * usual);
  return [...history, history[12] + lastWeek];
}

async function insertTick(
  boardType: BoardName,
  name: string,
  userId: string,
  daysAgo: number,
  overrides: Partial<typeof dbSchema.boardseshTicks.$inferInsert> = {},
): Promise<string> {
  const uuid = randomUUID();
  await db.insert(dbSchema.boardseshTicks).values({
    uuid,
    userId,
    boardType,
    climbUuid: uuidOf(name),
    angle: 40,
    status: 'send',
    climbedAt: noonBefore(daysAgo),
    ...overrides,
  });
  return uuid;
}

async function trending(boardType: BoardName, windowDays = 7) {
  const rows = await db
    .select()
    .from(dbSchema.boardClimbTrending)
    .where(
      and(eq(dbSchema.boardClimbTrending.boardType, boardType), eq(dbSchema.boardClimbTrending.windowDays, windowDays)),
    )
    .orderBy(dbSchema.boardClimbTrending.climbUuid);
  return rows.map(({ climbUuid, computedAt: _computedAt, boardType: _boardType, windowDays: _window, ...row }) => ({
    climb: climbUuid.slice(PREFIX.length),
    ...row,
  }));
}

async function trendingNames(boardType: BoardName, windowDays = 7): Promise<string[]> {
  return (await trending(boardType, windowDays)).map((row) => row.climb);
}

async function runMark(boardType: BoardName) {
  const [mark] = await db
    .select()
    .from(dbSchema.boardClimbTrendingRuns)
    .where(eq(dbSchema.boardClimbTrendingRuns.boardType, boardType));
  return mark;
}

/** Row versions of both written tables: any write, even one that changes nothing, moves an xmin. */
async function rowVersions(): Promise<unknown[]> {
  return [
    ...(await db.execute(sql`
      SELECT climb_uuid, window_days::text AS part, xmin::text AS version FROM board_climb_trending
      UNION ALL
      SELECT climb_uuid, angle || ':' || day, xmin::text FROM board_climb_ascent_days
      ORDER BY 1, 2`)),
  ];
}

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE board_climb_trending, board_climb_ascent_days, board_climb_trending_runs, board_climb_stats_history,
      board_climb_stats, boardsesh_ticks, board_climbs, content_privacy CASCADE`);
  await db.execute(sql`DELETE FROM users WHERE id LIKE ${`${PREFIX}%`}`);
  await db
    .insert(dbSchema.users)
    .values([...CLIMBERS, PRIVATE_CLIMBER, SETTER].map((id) => ({ id, email: `${id}@example.invalid`, name: id })));
  await db.insert(dbSchema.userProfiles).values({ userId: PRIVATE_CLIMBER, isPrivate: true });
});

describe('trending from the app counts', () => {
  async function seedSteadyBoard(lastWeek = 4): Promise<void> {
    for (const name of STEADY) {
      await insertClimb('tension', name);
      await insertAppCounts('tension', name, weekly(100, 4, lastWeek));
    }
  }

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
      'set-last-week': { createdAt: '2026-12-22 09:00:00.000000' },
      'published-last-week': { publishedAt: '2026-12-22T09:00:00.000Z' },
      hidden: { isHidden: true },
      unlisted: { isListed: false },
      draft: { isDraft: true },
    };
    for (const [name, overrides] of Object.entries(leftOut)) {
      await insertClimb('tension', name, overrides);
      await insertAppCounts('tension', name, weekly(5, 0, 20));
    }
    // Exactly 30 days old: no longer new.
    await insertClimb('tension', 'month-old', { createdAt: '2026-11-30 09:00:00.000000' });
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

  it('writes nothing on a second run of the same night', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
    await run('tension');
    const before = await rowVersions();

    const again = await run('tension', new Date('2026-12-30T09:00:00Z'));

    expect(again).toMatchObject({ recorded: 0, written: 0, removed: 0 });
    expect(await rowVersions()).toEqual(before);
  });

  it('records only the counts that changed the next night, and drops a climb that stopped rising', async () => {
    await seedSteadyBoard();
    await insertClimb('tension', 'riser');
    await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
    await run('tension');

    const setCount = (name: string, ascensionistCount: number) =>
      db
        .update(dbSchema.boardClimbStats)
        .set({ ascensionistCount, updatedAt: sql`now() + interval '1 minute'` })
        .where(eq(dbSchema.boardClimbStats.climbUuid, uuidOf(name)));
    await setCount('steady-0', 155);
    expect((await run('tension', nightAfter(1))).recorded).toBe(1);
    // A correction on the same day adds up instead of replacing the day.
    await setCount('steady-0', 153);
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
      { day: '2026-12-30', ascents: 152, gained: 4 },
      { day: '2026-12-31', ascents: 153, gained: 1 },
    ]);

    const result = await run('tension', nightAfter(14));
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

    // Sunday 9 May 2027: every seeded day is out of reach.
    await run('tension', new Date('2027-05-09T06:50:00Z'));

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
  /** Two climbers on the usual climb every week, so the board has a baseline. */
  async function seedUsualWeeks(): Promise<void> {
    await insertClimb('moonboard', 'usual');
    for (let week = 0; week < 12; week += 1) {
      await insertTick('moonboard', 'usual', CLIMBERS[0], week * 7 + 2);
      await insertTick('moonboard', 'usual', CLIMBERS[1], week * 7 + 4);
    }
  }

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
