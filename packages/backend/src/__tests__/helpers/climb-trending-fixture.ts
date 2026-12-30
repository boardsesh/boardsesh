import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { runRefreshClimbTrending, type JobLogger, type JobTransact } from '@boardsesh/db/jobs';
import type { BoardName } from '@boardsesh/shared-schema';
import { db } from '../../db/client';

/** Fixture of the nightly trending job's tests, on the test Postgres. */

export const PREFIX = 'climb-trending-';
/** In the past: a trigger stamps `updated_at` with the real clock, and the job reads it. */
export const NIGHT = new Date('2026-10-28T06:50:00Z');
export const LAYOUT = 11;
export const STEADY = Array.from({ length: 10 }, (_, index) => `steady-${index}`);
export const CLIMBERS = Array.from({ length: 6 }, (_, index) => `${PREFIX}climber-${index}`);
export const PRIVATE_CLIMBER = `${PREFIX}private`;
export const SETTER = `${PREFIX}setter`;

const silentLog = { info: () => {}, warn: () => {} };

export function uuidOf(name: string): string {
  return `${PREFIX}${name}`;
}

/** `days` before the night's UTC day, at noon. */
export function noonBefore(days: number): string {
  return new Date(Date.UTC(2026, 9, 28 - days, 12)).toISOString();
}

export function nightAfter(days: number): Date {
  return new Date(NIGHT.getTime() + days * 86_400_000);
}

export function run(
  board: BoardName,
  now = NIGHT,
  overrides: { transact?: JobTransact; signal?: AbortSignal; log?: JobLogger } = {},
) {
  return runRefreshClimbTrending({
    db,
    signal: new AbortController().signal,
    log: silentLog,
    now,
    boards: [board],
    ...overrides,
  }).then(([result]) => result);
}

export async function insertClimb(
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

let nextHistoryRow = 0;

/** Ids rise with the date whatever order a test inserts in: the job looks snapshots up by id. */
function historyId(daysAgo: number): bigint {
  nextHistoryRow += 1;
  return BigInt((1000 - daysAgo) * 1_000_000 + nextHistoryRow);
}

export async function insertHistory(
  boardType: BoardName,
  name: string,
  points: ReadonlyArray<{ daysAgo: number; count: number }>,
  angle = 40,
): Promise<void> {
  // Like the real snapshot, which skips climbs with no ascents.
  const climbed = points.filter(({ count }) => count > 0);
  if (climbed.length > 0) {
    await db.insert(dbSchema.boardClimbStatsHistory).values(
      climbed.map(({ daysAgo, count }) => ({
        id: historyId(daysAgo),
        boardType,
        climbUuid: uuidOf(name),
        angle,
        ascensionistCount: count,
        createdAt: noonBefore(daysAgo),
      })),
    );
  }
}

/** Set a climb's live count, as a sync on `night` would. */
export async function syncCount(
  boardType: BoardName,
  name: string,
  ascensionistCount: number,
  { night = NIGHT, angle = 40 }: { night?: Date; angle?: number } = {},
): Promise<void> {
  const synced = { ascensionistCount, upstreamSyncedAt: night.toISOString(), updatedAt: night };
  await db
    .insert(dbSchema.boardClimbStats)
    .values({ boardType, climbUuid: uuidOf(name), angle, ...synced })
    .onConflictDoUpdate({
      target: [dbSchema.boardClimbStats.boardType, dbSchema.boardClimbStats.climbUuid, dbSchema.boardClimbStats.angle],
      set: synced,
    });
}

/** Weekly snapshots of `counts` (oldest first, the last one a week before the night), then today's stats. */
export async function insertAppCounts(boardType: BoardName, name: string, counts: number[], angle = 40): Promise<void> {
  const history = counts.slice(0, -1);
  await insertHistory(
    boardType,
    name,
    history.map((count, index) => ({ daysAgo: (history.length - index) * 7, count })),
    angle,
  );
  await syncCount(boardType, name, counts.at(-1) ?? 0, { angle });
}

/** Thirteen weekly snapshots and today: `start`, then `usual` more each week, then `lastWeek` more. */
export function weekly(start: number, usual: number, lastWeek: number): number[] {
  const history = Array.from({ length: 13 }, (_, week) => start + week * usual);
  return [...history, history[12] + lastWeek];
}

export async function insertTick(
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

export async function trending(boardType: BoardName, windowDays = 7) {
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

export async function trendingNames(boardType: BoardName, windowDays = 7): Promise<string[]> {
  return (await trending(boardType, windowDays)).map((row) => row.climb);
}

export async function runMark(boardType: BoardName) {
  const [mark] = await db
    .select()
    .from(dbSchema.boardClimbTrendingRuns)
    .where(eq(dbSchema.boardClimbTrendingRuns.boardType, boardType));
  return mark;
}

/** Row versions of both written tables: any write, even one that changes nothing, moves an xmin. */
export async function rowVersions(): Promise<unknown[]> {
  return [
    ...(await db.execute(sql`
      SELECT climb_uuid, window_days::text AS part, xmin::text AS version FROM board_climb_trending
      UNION ALL
      SELECT climb_uuid, angle || ':' || day, xmin::text FROM board_climb_ascent_days
      ORDER BY 1, 2`)),
  ];
}

export async function resetTrendingFixture(): Promise<void> {
  await db.execute(sql`
    TRUNCATE board_climb_trending, board_climb_ascent_days, board_climb_trending_runs, board_climb_stats_history,
      board_climb_stats, boardsesh_ticks, board_climbs, content_privacy CASCADE`);
  await db.execute(sql`DELETE FROM users WHERE id LIKE ${`${PREFIX}%`}`);
  await db
    .insert(dbSchema.users)
    .values([...CLIMBERS, PRIVATE_CLIMBER, SETTER].map((id) => ({ id, email: `${id}@example.invalid`, name: id })));
  await db.insert(dbSchema.userProfiles).values({ userId: PRIVATE_CLIMBER, isPrivate: true });
}

/** Ten climbs with 4 ascents a week, so the board has a baseline. */
export async function seedSteadyBoard(lastWeek = 4): Promise<void> {
  for (const name of STEADY) {
    await insertClimb('tension', name);
    await insertAppCounts('tension', name, weekly(100, 4, lastWeek));
  }
}

/** Two climbers on the usual climb every week, so the board has a baseline. */
export async function seedUsualWeeks(boardType: BoardName = 'moonboard'): Promise<void> {
  await insertClimb(boardType, 'usual');
  for (let week = 0; week < 12; week += 1) {
    await insertTick(boardType, 'usual', CLIMBERS[0], week * 7 + 2);
    await insertTick(boardType, 'usual', CLIMBERS[1], week * 7 + 4);
  }
}
