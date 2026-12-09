/**
 * The new-benchmarks diff (`refreshBenchmarkMarks`) against the test Postgres:
 * what a first run, a seeded first run and later runs write to
 * `board_benchmark_marks`, with NaN rows in both the current stats and the
 * history. The planner's rules are pinned without a database in
 * packages/db/src/queries/benchmark-marks/__tests__; this proves the SQL that
 * feeds it and the writes that follow.
 *
 * Two made-up board types keep the run away from every other file's catalog:
 * `bm-plain` is diffed like Kilter (first run baseline), `bm-seeded` like
 * Tension and MoonBoard (first run dated from history).
 */
import { and, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import { refreshBenchmarkMarks, type JobLogger } from '@boardsesh/db/jobs';
import { db } from '../db/client';

const PREFIX = 'benchmark-marks-job-';
const PLAIN = 'bm-plain';
const SEEDED = 'bm-seeded';
const LAYOUT = 11;
const ANGLE = 40;

const FIRST_SNAPSHOT = '2025-06-01 06:00:00';
const LATER_SNAPSHOT = '2026-09-14 06:00:00';
const FIRST_RUN = new Date('2026-12-02T06:00:00.000Z');
const SECOND_RUN = new Date('2026-12-03T06:00:00.000Z');
const THIRD_RUN = new Date('2026-12-04T06:00:00.000Z');

const silentLog: JobLogger = { info: () => {}, warn: () => {} };
const warnings: string[] = [];
const recordingLog: JobLogger = {
  info: () => {},
  warn: (message) => {
    warnings.push(message);
  },
};

type BenchmarkValue = 'real' | 'nan' | 'zero' | 'null';
const BENCHMARK_SQL = {
  real: sql`20::double precision`,
  nan: sql`'NaN'::double precision`,
  zero: sql`0::double precision`,
  null: sql`NULL::double precision`,
} as const;

function climbUuid(name: string): string {
  return `${PREFIX}${name}`;
}

async function insertClimb(boardType: string, name: string): Promise<void> {
  await db.insert(dbSchema.boardClimbs).values({
    uuid: climbUuid(name),
    boardType,
    layoutId: LAYOUT,
    setterUsername: 'benchmark-setter',
    name,
    frames: '',
    framesCount: 1,
    isDraft: false,
    isListed: true,
  });
}

async function setStats(boardType: string, name: string, benchmark: BenchmarkValue, angle = ANGLE): Promise<void> {
  await db.execute(sql`
    INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, benchmark_difficulty, ascensionist_count)
    VALUES (${boardType}, ${climbUuid(name)}, ${angle}, 20, ${BENCHMARK_SQL[benchmark]}, 10)
    ON CONFLICT (board_type, climb_uuid, angle) DO UPDATE SET benchmark_difficulty = EXCLUDED.benchmark_difficulty
  `);
}

async function insertHistory(
  boardType: string,
  name: string,
  benchmark: BenchmarkValue,
  createdAt: string,
  angle = ANGLE,
) {
  await db.execute(sql`
    INSERT INTO board_climb_stats_history (board_type, climb_uuid, angle, display_difficulty, benchmark_difficulty, created_at)
    VALUES (${boardType}, ${climbUuid(name)}, ${angle}, 20, ${BENCHMARK_SQL[benchmark]}, ${createdAt}::timestamp)
  `);
}

async function ledger(boardType: string) {
  const rows = await db
    .select()
    .from(dbSchema.boardBenchmarkMarks)
    .where(eq(dbSchema.boardBenchmarkMarks.boardType, boardType))
    .orderBy(dbSchema.boardBenchmarkMarks.climbUuid, dbSchema.boardBenchmarkMarks.angle);
  return rows.map((row) => ({
    climb: row.climbUuid.slice(PREFIX.length),
    angle: row.angle,
    kind: row.kind,
    firstMarkedAt: row.firstMarkedAt.toISOString(),
    clearedAt: row.clearedAt?.toISOString() ?? null,
    isBaseline: row.isBaseline,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

function run(boardType: string, now: Date, log = silentLog) {
  return refreshBenchmarkMarks({
    db,
    transact: (callback) => db.transaction((transaction) => callback(transaction)),
    signal: new AbortController().signal,
    log,
    now,
    boardTypes: [boardType],
    historySeededBoards: [SEEDED],
  });
}

async function clearFixture(): Promise<void> {
  await db.delete(dbSchema.boardBenchmarkMarks).where(like(dbSchema.boardBenchmarkMarks.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbStatsHistory).where(like(dbSchema.boardClimbStatsHistory.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbStats).where(like(dbSchema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbs).where(like(dbSchema.boardClimbs.uuid, `${PREFIX}%`));
}

describe('refreshBenchmarkMarks', () => {
  beforeEach(async () => {
    warnings.length = 0;
    await clearFixture();
  });
  afterAll(clearFixture);

  it('stores a plain first run as baseline and ignores NaN, zero and NULL rows', async () => {
    for (const [name, value] of [
      ['real-a', 'real'],
      ['real-b', 'real'],
      ['nan', 'nan'],
      ['zero', 'zero'],
      ['null', 'null'],
    ] as const) {
      await insertClimb(PLAIN, name);
      await setStats(PLAIN, name, value);
    }
    // A stats row whose climb has not arrived: still part of the baseline.
    await setStats(PLAIN, 'orphan', 'real');

    const [result] = await run(PLAIN, FIRST_RUN);
    expect(result).toMatchObject({ board: PLAIN, firstRun: true, current: 3, inserted: 3, newMarks: 0 });
    const rows = await ledger(PLAIN);
    expect(rows.map((row) => [row.climb, row.isBaseline, row.firstMarkedAt, row.kind])).toEqual([
      ['orphan', true, FIRST_RUN.toISOString(), 'official'],
      ['real-a', true, FIRST_RUN.toISOString(), 'official'],
      ['real-b', true, FIRST_RUN.toISOString(), 'official'],
    ]);
  });

  it('seeds a first run from history: first snapshot is baseline, later is dated, unsnapshotted is now', async () => {
    for (const name of ['in-first', 'later', 'this-week', 'nan-today']) {
      await insertClimb(SEEDED, name);
    }
    await setStats(SEEDED, 'in-first', 'real');
    await setStats(SEEDED, 'later', 'real');
    await setStats(SEEDED, 'this-week', 'real');
    await setStats(SEEDED, 'nan-today', 'nan');
    // First snapshot: only in-first is a real benchmark; `later` is NaN there,
    // which must not count as marked.
    await insertHistory(SEEDED, 'in-first', 'real', FIRST_SNAPSHOT);
    await insertHistory(SEEDED, 'later', 'nan', FIRST_SNAPSHOT);
    await insertHistory(SEEDED, 'nan-today', 'nan', FIRST_SNAPSHOT);
    await insertHistory(SEEDED, 'in-first', 'real', LATER_SNAPSHOT);
    await insertHistory(SEEDED, 'later', 'real', LATER_SNAPSHOT);

    const [result] = await run(SEEDED, FIRST_RUN);
    expect(result).toMatchObject({ firstRun: true, current: 3, inserted: 3, newMarks: 2 });
    expect((await ledger(SEEDED)).map((row) => [row.climb, row.isBaseline, row.firstMarkedAt])).toEqual([
      ['in-first', true, '2025-06-01T06:00:00.000Z'],
      ['later', false, '2026-09-14T06:00:00.000Z'],
      ['this-week', false, FIRST_RUN.toISOString()],
    ]);
  });

  it('dates a seeded mark from its own angle only, never from other angles of the climb', async () => {
    for (const name of ['in-first', 'later']) {
      await insertClimb(SEEDED, name);
    }
    await setStats(SEEDED, 'in-first', 'real');
    await setStats(SEEDED, 'later', 'real');
    await setStats(SEEDED, 'later', 'zero', 45);
    await insertHistory(SEEDED, 'in-first', 'real', FIRST_SNAPSHOT);
    await insertHistory(SEEDED, 'later', 'nan', FIRST_SNAPSHOT);
    // A real row at 45°, which is not marked today, must not date the 40° mark.
    await insertHistory(SEEDED, 'later', 'real', FIRST_SNAPSHOT, 45);
    await insertHistory(SEEDED, 'later', 'real', LATER_SNAPSHOT);

    await run(SEEDED, FIRST_RUN);
    expect((await ledger(SEEDED)).map((row) => [row.climb, row.angle, row.isBaseline, row.firstMarkedAt])).toEqual([
      ['in-first', ANGLE, true, '2025-06-01T06:00:00.000Z'],
      ['later', ANGLE, false, '2026-09-14T06:00:00.000Z'],
    ]);
  });

  it('stores a seeded board with no history at all as a plain baseline', async () => {
    await insertClimb(SEEDED, 'no-history');
    await setStats(SEEDED, 'no-history', 'real');
    const [result] = await run(SEEDED, FIRST_RUN);
    expect(result).toMatchObject({ firstRun: true, newMarks: 0, inserted: 1 });
  });

  it('dates new marks, clears gone ones, relists without re-dating, and re-runs to no change', async () => {
    for (const name of ['kept', 'dropped', 'added']) {
      await insertClimb(PLAIN, name);
    }
    await setStats(PLAIN, 'kept', 'real');
    await setStats(PLAIN, 'dropped', 'real');
    await setStats(PLAIN, 'added', 'zero');
    await run(PLAIN, FIRST_RUN);

    // Night two: `added` becomes a benchmark, `dropped` turns to NaN.
    await setStats(PLAIN, 'added', 'real');
    await setStats(PLAIN, 'dropped', 'nan');
    const [second] = await run(PLAIN, SECOND_RUN);
    expect(second).toMatchObject({ firstRun: false, inserted: 1, newMarks: 1, cleared: 1, relisted: 0 });
    expect((await ledger(PLAIN)).map((row) => [row.climb, row.isBaseline, row.firstMarkedAt, row.clearedAt])).toEqual([
      ['added', false, SECOND_RUN.toISOString(), null],
      ['dropped', true, FIRST_RUN.toISOString(), SECOND_RUN.toISOString()],
      ['kept', true, FIRST_RUN.toISOString(), null],
    ]);

    // Night three: `dropped` is back and keeps its first date and baseline.
    await setStats(PLAIN, 'dropped', 'real');
    const [third] = await run(PLAIN, THIRD_RUN);
    expect(third).toMatchObject({ inserted: 0, cleared: 0, relisted: 1 });
    const afterRelist = await ledger(PLAIN);
    expect(afterRelist.find((row) => row.climb === 'dropped')).toMatchObject({
      firstMarkedAt: FIRST_RUN.toISOString(),
      clearedAt: null,
      isBaseline: true,
    });

    // A repeat of night three writes nothing.
    const [repeat] = await run(PLAIN, new Date('2026-12-04T07:00:00.000Z'));
    expect(repeat).toMatchObject({ inserted: 0, cleared: 0, relisted: 0 });
    expect(await ledger(PLAIN)).toEqual(afterRelist);
  });

  it('moves a mark to its canonical climb through board_climb_aliases, keeping its date', async () => {
    for (const name of ['kept', 'duplicate', 'canonical', 'fresh']) {
      await insertClimb(PLAIN, name);
    }
    await setStats(PLAIN, 'kept', 'real');
    await setStats(PLAIN, 'duplicate', 'real');
    await run(PLAIN, FIRST_RUN);

    // Night two: a dedup pass merges `duplicate` into `canonical` and the
    // benchmark follows it; `fresh` is a real new benchmark.
    await db.insert(dbSchema.boardClimbAliases).values({
      boardType: PLAIN,
      aliasUuid: climbUuid('duplicate').toUpperCase(),
      canonicalUuid: climbUuid('canonical'),
      source: 'test',
    });
    await setStats(PLAIN, 'duplicate', 'nan');
    await setStats(PLAIN, 'canonical', 'real');
    await setStats(PLAIN, 'fresh', 'real');
    const [second] = await run(PLAIN, SECOND_RUN);
    expect(second).toMatchObject({ inserted: 2, newMarks: 1, moves: 1, cleared: 1 });
    expect((await ledger(PLAIN)).map((row) => [row.climb, row.isBaseline, row.firstMarkedAt, row.clearedAt])).toEqual([
      ['canonical', true, FIRST_RUN.toISOString(), null],
      ['duplicate', true, FIRST_RUN.toISOString(), SECOND_RUN.toISOString()],
      ['fresh', false, SECOND_RUN.toISOString(), null],
      ['kept', true, FIRST_RUN.toISOString(), null],
    ]);
  });

  it('trips the breaker for a flood of new marks on one layout and stores them as baseline', async () => {
    await insertClimb(PLAIN, 'seed');
    await setStats(PLAIN, 'seed', 'real');
    await run(PLAIN, FIRST_RUN);

    const flood = Array.from({ length: 201 }, (_, index) => `flood-${String(index).padStart(3, '0')}`);
    await db.insert(dbSchema.boardClimbs).values(
      flood.map((name) => ({
        uuid: climbUuid(name),
        boardType: PLAIN,
        layoutId: LAYOUT,
        setterUsername: 'benchmark-setter',
        name,
        frames: '',
        framesCount: 1,
        isDraft: false,
        isListed: true,
      })),
    );
    for (const name of flood) {
      await setStats(PLAIN, name, 'real');
    }

    const [result] = await run(PLAIN, SECOND_RUN, recordingLog);
    expect(result.breakerTrips).toEqual([
      { reason: 'layout', layoutId: LAYOUT, day: '2026-12-03', count: 201, threshold: 200 },
    ]);
    expect(result).toMatchObject({ inserted: 201, newMarks: 0 });
    expect(warnings).toHaveLength(1);
    const newRows = await db
      .select({ id: dbSchema.boardBenchmarkMarks.id })
      .from(dbSchema.boardBenchmarkMarks)
      .where(
        and(eq(dbSchema.boardBenchmarkMarks.boardType, PLAIN), eq(dbSchema.boardBenchmarkMarks.isBaseline, false)),
      );
    expect(newRows).toHaveLength(0);
  });

  it('never diffs spray walls', async () => {
    expect(await run('spray', FIRST_RUN)).toEqual([]);
  });
});
