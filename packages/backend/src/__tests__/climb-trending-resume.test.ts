/**
 * The first trending run is long, so it works in short write batches and an
 * interrupted one is continued, not started again (docs/data/trending.md,
 * "First run"). The rule itself is covered in climb-trending.test.ts.
 */
import { sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vite-plus/test';
import type { JobTransact } from '@boardsesh/db/jobs';
import { currentCounts, foldAscentCounts } from '@boardsesh/db/queries';
import { db } from '../db/client';
import {
  LAYOUT,
  NIGHT,
  insertAppCounts,
  insertClimb,
  nightAfter,
  noonBefore,
  resetTrendingFixture,
  run,
  runMark,
  seedSteadyBoard,
  trending,
  uuidOf,
  weekly,
} from './helpers/climb-trending-fixture';

/** More climbs than two of the job's batches of today's counts. */
const CROWD = 4_500;

/** Climbs with a snapshot a week ago, spread over three batches of history ids, and 60 ascents since. */
async function seedCrowd() {
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, frames_count, is_draft, is_listed, created_at)
    SELECT ${uuidOf('crowd-')} || n, 'tension', ${LAYOUT}, 'crowd', '', 1, false, true, '2025-03-01 10:00:00.000000'
    FROM generate_series(1, ${CROWD}::int) n`);
  await db.execute(sql`
    INSERT INTO board_climb_stats_history (id, board_type, climb_uuid, angle, ascensionist_count, created_at)
    SELECT 993005000 + n * 15, 'tension', ${uuidOf('crowd-')} || n, 40, 100, ${noonBefore(7)}::timestamp
    FROM generate_series(1, ${CROWD}::int) n`);
  await db.execute(sql`
    INSERT INTO board_climb_stats (board_type, climb_uuid, angle, ascensionist_count, upstream_synced_at, updated_at)
    SELECT 'tension', ${uuidOf('crowd-')} || n, 40, 160, ${NIGHT.toISOString()}::timestamp, ${NIGHT.toISOString()}::timestamp
    FROM generate_series(1, ${CROWD}::int) n`);
}

async function ascentRows(): Promise<Array<Record<string, unknown>>> {
  return [
    ...(await db.execute<Record<string, unknown>>(sql`
      SELECT climb_uuid, angle, day::text AS day, ascensionist_count::int AS ascents, gained, xmin::text AS version
      FROM board_climb_ascent_days ORDER BY climb_uuid, angle, day`)),
  ];
}

const withoutVersion = (rows: Array<Record<string, unknown>>) => rows.map(({ version: _version, ...row }) => row);

/** Commits `batches` write batches, then the worker loses the attempt. */
function interruptAfter(batches: number) {
  const stopped = new AbortController();
  let committed = 0;
  const transact: JobTransact = async (callback) => {
    const result = await db.transaction((transaction) => callback(transaction));
    committed += 1;
    if (committed === batches) {
      stopped.abort();
    }
    return result;
  };
  return { transact, signal: stopped.signal };
}

async function finalState(now: Date, log: string[] = []) {
  await run('tension', now, { log: { info: (message) => log.push(message), warn: () => {} } });
  const mark = await runMark('tension');
  return {
    ascents: withoutVersion(await ascentRows()),
    week: await trending('tension', 7),
    month: await trending('tension', 28),
    mark: { statsUpdatedThrough: mark.statsUpdatedThrough, dailySince: mark.dailySince },
  };
}

async function seed() {
  await resetTrendingFixture();
  await seedSteadyBoard();
  await insertClimb('tension', 'riser');
  await insertAppCounts('tension', 'riser', weekly(20, 1, 12));
}

beforeEach(seed);

// 12 batches for the first 12 snapshots, 3 for the one with the crowd, then 3 for today's counts.
it.each([
  ['between two snapshots', 5, 0],
  ['inside a snapshot', 13, 0],
  ["inside today's counts", 17, 0],
  ["inside today's counts, continued a day later", 17, 1],
])('continues a first run that was cut off %s', async (_label, batches, daysLater) => {
  await seedCrowd();
  const continuedAt = nightAfter(daysLater);
  const uninterrupted = await finalState(continuedAt);
  expect(uninterrupted.ascents.filter((row) => String(row.climb_uuid).includes('crowd'))).toHaveLength(CROWD * 2);

  await seed();
  await seedCrowd();
  await expect(run('tension', NIGHT, interruptAfter(batches))).rejects.toThrow();
  expect(await runMark('tension')).toBeUndefined();
  const kept = await ascentRows();
  expect(kept.length).toBeGreaterThan(0);

  const log: string[] = [];
  expect(await finalState(continuedAt, log)).toEqual(uninterrupted);

  // The days before the interruption are neither written nor read again.
  const lastDay = kept
    .map((row) => String(row.day))
    .sort()
    .at(-1)!;
  const after = new Set((await ascentRows()).map((row) => JSON.stringify(row)));
  const finished = kept.filter((row) => String(row.day) < lastDay);
  expect(finished.every((row) => after.has(JSON.stringify(row)))).toBe(true);
  const foldedAgain = log.filter((message) => message.includes('tension snapshot '));
  expect(foldedAgain.every((message) => message.split('snapshot ')[1].slice(0, 10) >= lastDay)).toBe(true);
  expect(log).toContainEqual(expect.stringContaining(`going on with the backfill at ${lastDay}`));
});

it('writes in bounded batches and logs each one with its rows and time', async () => {
  await seedCrowd();
  const log: string[] = [];
  await finalState(NIGHT, log);
  expect(log[0]).toContain('backfill of tension: looking for weekly snapshots since');
  const parts = log.filter((message) =>
    /tension counts of 2026-10-28, part \d of 3: \d+ rows in \d+\.\ds/.test(message),
  );
  expect(parts).toHaveLength(3);
  expect(log.filter((message) => message.includes('tension snapshot 2026-10-21 (13 of 13), part'))).toHaveLength(3);
});

it('looks a climb up by its key when the table has no statistics yet', async () => {
  // Postgres otherwise reads the board's whole record for every count (see foldAscentCounts).
  await db.execute(sql`DELETE FROM pg_statistic WHERE starelid = 'board_climb_ascent_days'::regclass`);
  let plan: string[] = [];
  const explaining = {
    execute: async (statement: ReturnType<typeof sql>) => {
      plan = [...(await db.execute<{ 'QUERY PLAN': string }>(sql`EXPLAIN ${statement}`))].map(
        (row) => row['QUERY PLAN'],
      );
      return [];
    },
  } as unknown as Parameters<typeof foldAscentCounts>[0];
  await foldAscentCounts(
    explaining,
    'tension',
    '2026-10-28',
    currentCounts('tension', null, { after: null, through: null }),
  );
  const lookups = plan.filter((line) => /board_climb_ascent_days (earlier|known)/.test(line));
  expect(lookups.length).toBeGreaterThanOrEqual(2);
  expect(lookups.filter((line) => line.includes('board_day_idx'))).toEqual([]);
});
