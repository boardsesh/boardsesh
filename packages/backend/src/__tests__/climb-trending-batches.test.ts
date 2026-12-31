/**
 * How the trending job cuts its work up (docs/data/trending.md, "The job"):
 * small batches give the rows whole snapshots would, a night's counts are never
 * split, and no read can hang on to the worker.
 */
import { sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vite-plus/test';
import { boundedRead, type JobTransact } from '@boardsesh/db/jobs';
import { currentCounts, foldAscentCounts, snapshotCounts, WHOLE_BOARD } from '@boardsesh/db/queries';
import { db } from '../db/client';
import {
  NIGHT,
  nightAfter,
  noonBefore,
  resetTrendingFixture,
  run,
  runMark,
  uuidOf,
} from './helpers/climb-trending-fixture';

const BOARD = 'tension';
/** Two angles each, so more stats rows than two batches of a first run hold. */
const CLIMBS = 2_300;
const SNAPSHOT_AGES = [21, 14, 7];

beforeEach(resetTrendingFixture);

/**
 * What each climb's count did by step 0..3 (three snapshots, then today). Climb
 * 0 mod 5 rises, 1 jumps too far, 2 drops and comes back, 3 is merged into, and
 * 4 first appears late. Angle 45 moves one step after angle 40.
 */
const countAt = (step: number) => sql`CASE n % 5
  WHEN 0 THEN 100 + 3 * GREATEST(${step}::int - (angle = 45)::int, 0)
  WHEN 1 THEN 100 + CASE WHEN ${step}::int > 1 + (angle = 45)::int THEN 900 ELSE 0 END
  WHEN 2 THEN CASE WHEN ${step}::int = 1 + (angle = 45)::int THEN 60 ELSE 100 + ${step}::int END
  WHEN 3 THEN 100 + CASE WHEN ${step}::int > 1 THEN 40 ELSE 0 END
  ELSE CASE WHEN ${step}::int > 1 + (angle = 45)::int THEN 80 END
END`;

const crowd = sql`generate_series(1, ${CLIMBS}::int) n CROSS JOIN (VALUES (40), (45)) angles (angle)`;
const crowdUuid = sql`${uuidOf('crowd-')} || lpad(n::text, 5, '0')`;

/** Each snapshot has all of angle 40 first and angle 45 after it, so every climb lies in two batches of ids. */
function firstIdOf(step: number): number {
  return 1_000_000 * (step + 1);
}

async function seedClimbs() {
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, frames_count, is_draft, is_listed, created_at)
    SELECT ${crowdUuid}, ${BOARD}, 11, 'crowd', '', 1, false, true, '2025-03-01 10:00:00.000000'
    FROM generate_series(1, ${CLIMBS}::int) n`);
}

async function seedVariedCrowd() {
  await seedClimbs();
  await db.execute(sql`
    INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source, first_seen_at)
    SELECT ${BOARD}, 'alias-' || n, ${crowdUuid}, 'aurora', ${noonBefore(9)}::timestamp
    FROM generate_series(1, ${CLIMBS}::int) n WHERE n % 5 = 3`);
  for (const [step, daysAgo] of SNAPSHOT_AGES.entries()) {
    await db.execute(sql`
      INSERT INTO board_climb_stats_history (id, board_type, climb_uuid, angle, ascensionist_count, created_at)
      SELECT ${firstIdOf(step)}::int + n * 11 + (angle = 45)::int * 30000, ${BOARD}, ${crowdUuid}, angle,
        ${countAt(step)}, ${noonBefore(daysAgo)}::timestamp
      FROM ${crowd}`);
  }
  await setCounts(countAt(SNAPSHOT_AGES.length), NIGHT);
}

async function setCounts(count: ReturnType<typeof sql>, night: Date) {
  const stamp = night.toISOString();
  await db.execute(sql`
    INSERT INTO board_climb_stats (board_type, climb_uuid, angle, ascensionist_count, upstream_synced_at, updated_at)
    SELECT ${BOARD}, ${crowdUuid}, angle, ${count}, ${stamp}::timestamp, ${stamp}::timestamp FROM ${crowd}
    ON CONFLICT (board_type, climb_uuid, angle) DO UPDATE SET ascensionist_count = excluded.ascensionist_count,
      upstream_synced_at = excluded.upstream_synced_at, updated_at = excluded.updated_at`);
}

type AscentRow = { climb_uuid: string; angle: number; day: string; ascents: number; gained: number };

async function ascentRows(): Promise<AscentRow[]> {
  return [
    ...(await db.execute<AscentRow>(sql`
      SELECT climb_uuid, angle, day::text AS day, ascensionist_count::int AS ascents, gained
      FROM board_climb_ascent_days ORDER BY climb_uuid, angle, day`)),
  ];
}

it('records in batches what whole snapshots would, merges, jumps and corrections included', async () => {
  await seedVariedCrowd();
  const log: string[] = [];
  await run(BOARD, NIGHT, { log: { info: (message) => log.push(message), warn: () => {} } });
  expect(log.filter((message) => message.includes('snapshot 2026-10-21 (3 of 3), part'))).toHaveLength(3);
  expect(log.filter((message) => /counts of 2026-10-28, part \d of 3:/.test(message))).toHaveLength(3);
  const inBatches = await ascentRows();

  await db.execute(sql`TRUNCATE board_climb_ascent_days`);
  for (const [step, daysAgo] of SNAPSHOT_AGES.entries()) {
    const whole = { firstId: String(firstIdOf(step)), lastId: String(firstIdOf(step) + 999_999) };
    const snapshot = { boardType: BOARD, day: noonBefore(daysAgo).slice(0, 10), ...whole };
    await foldAscentCounts(db, BOARD, snapshot.day, snapshotCounts(snapshot, whole));
  }
  await foldAscentCounts(db, BOARD, '2026-10-28', currentCounts(BOARD, null, WHOLE_BOARD));

  expect(inBatches).toEqual(await ascentRows());
  const gainsOf = (climb: number, angle: number) =>
    inBatches
      .filter((row) => row.climb_uuid.endsWith(`crowd-${String(climb).padStart(5, '0')}`) && row.angle === angle)
      .map((row) => row.gained);
  // The fixture does what it says: a rise, a jump, a correction, a merge and a late arrival.
  expect([gainsOf(5, 40), gainsOf(6, 40), gainsOf(7, 40), gainsOf(8, 40), gainsOf(9, 40), gainsOf(9, 45)]).toEqual([
    [0, 3, 3, 3],
    [0, 0],
    [0, 0, 2, 1],
    [0, 0],
    [0],
    [80],
  ]);
});

/** Runs one write batch, then loses the attempt: before the commit, or right after it. */
function losingTheAttempt(when: 'before' | 'after') {
  const stopped = new AbortController();
  const transact: JobTransact = async (callback) => {
    const result = await db.transaction(async (transaction) => {
      const written = await callback(transaction);
      if (when === 'before') {
        throw new Error('attempt lost');
      }
      return written;
    });
    stopped.abort();
    return result;
  };
  return { transact, signal: stopped.signal };
}

it.each(['before', 'after'] as const)(
  'gives every climb the same allowance after a night lost %s its first commit',
  async (when) => {
    await seedClimbs();
    await setCounts(sql`100`, NIGHT);
    await run(BOARD);
    // 40 ascents a night is climbing, 80 in one night is not. A pause in the sync first, so the nightly record has to start again.
    await setCounts(sql`140`, nightAfter(5));
    await expect(run(BOARD, nightAfter(5), losingTheAttempt(when))).rejects.toThrow();
    await setCounts(sql`180`, nightAfter(6));
    await run(BOARD, nightAfter(6));

    const perClimb = await db.execute<{ gained: number; climbs: number }>(sql`
    SELECT gained, count(*)::int AS climbs FROM (
      SELECT climb_uuid, angle, sum(gained)::int AS gained FROM board_climb_ascent_days
      WHERE day > '2026-10-28' GROUP BY climb_uuid, angle
    ) totals GROUP BY gained`);
    expect([...perClimb]).toEqual([{ gained: 80, climbs: CLIMBS * 2 }]);
    expect((await runMark(BOARD)).dailySince).toBe(when === 'before' ? '2026-11-03' : '2026-11-02');
  },
);

it('gives up on a read when the attempt is lost, and limits every statement', async () => {
  const attempt = new AbortController();
  const hanging = boundedRead({ db, signal: attempt.signal }, (reader) => reader.execute(sql`SELECT pg_sleep(3)`));
  setTimeout(() => attempt.abort(new Error('attempt lost')), 100);
  const startedAt = Date.now();
  await expect(hanging).rejects.toThrow('attempt lost');
  expect(Date.now() - startedAt).toBeLessThan(2_000);

  const settings = await boundedRead({ db, signal: new AbortController().signal }, (reader) =>
    reader
      .select({
        timeout: sql<string>`current_setting('statement_timeout')`,
        workers: sql<string>`current_setting('max_parallel_workers_per_gather')`,
      })
      .from(sql`(SELECT 1) one`),
  );
  expect(settings).toEqual([{ timeout: '5min', workers: '0' }]);
});
