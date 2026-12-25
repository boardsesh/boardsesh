/**
 * The contribution points triggers (`science-alignment.md` 6.3, 6.4), on the
 * real test Postgres: the catalogue writes that never reach logbook_changes
 * still drop the key the worker needs, and only when it can matter.
 *
 * - `grade:` when a climb-angle gets a different strength bonus or bonus
 *   source, from board_climb_grades or a MoonBoard catalogue benchmark (NaN
 *   included, D11), rounded half to even as `strengthGradeFor` rounds;
 * - `canon:` for the alias climb and the climb it resolves to, before and
 *   after, so a tick two hops up the alias chain, and beta on an alias with no
 *   tick, moves with the re-point.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  boardBetaLinks,
  boardClimbAliases,
  boardClimbGrades,
  boardClimbStats,
  contributionDirty,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import { canonGroupKey, gradeGroupKey } from '@boardsesh/contribution-points';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import {
  ALIAS_CLIMB,
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  dirtyKeys,
  insertPastSend,
  ledgerRows,
  livePoints,
  MOONBOARD,
  nameTestGrades,
  postUserBeta,
  resetLedger,
  seedAccountsAndClimbs,
  SENDER,
  SETTERS,
  settleAndRun,
} from './fixtures';

const MOON_CLIMB = 'cp-moon-climb';
const MOON_TICK = 'cp-moon-tick';

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await db.delete(boardClimbAliases).where(inArray(boardClimbAliases.aliasUuid, [...CLIMBS]));
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

const gradeRowOf = (climbUuid: string) =>
  and(eq(boardClimbGrades.boardType, BOARD), eq(boardClimbGrades.climbUuid, climbUuid));

const crowdGrade = (climbUuid: string, localGrade: number, boardType: string = BOARD) => ({
  boardType,
  climbUuid,
  angle: ANGLE,
  localGrade,
  confidence: 'confirmed',
  modelVersion: 'test',
  coeffVersion: 'test',
});

/** A MoonBoard send fact, written straight to the facts table: MoonBoard climbs have no test catalogue rows. */
async function insertMoonSendFact() {
  await db.insert(contributionTickFacts).values({
    tickUuid: MOON_TICK,
    tickId: 1,
    userId: SENDER,
    boardType: MOONBOARD,
    climbUuid: MOON_CLIMB,
    canonicalClimbUuid: MOON_CLIMB,
    angle: ANGLE,
    status: 'send',
    createdAt: new Date(),
    climbedAt: new Date(),
  });
}

async function removeMoonRows() {
  await db.delete(boardClimbStats).where(eq(boardClimbStats.climbUuid, MOON_CLIMB));
  await db.delete(boardClimbGrades).where(eq(boardClimbGrades.climbUuid, MOON_CLIMB));
  await db.delete(contributionTickFacts).where(eq(contributionTickFacts.tickUuid, MOON_TICK));
  await db.delete(contributionDirty);
}

/** The keys waiting now, then an empty outbox for the next step. */
async function takeDirtyKeys(): Promise<string[]> {
  const keys = await dirtyKeys();
  await db.delete(contributionDirty);
  return keys;
}

describe('grade trigger', () => {
  it('writes a grade key only when the bonus or its source moves', async () => {
    await nameTestGrades(BOARD);
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await settleAndRun();
    const key = gradeGroupKey(BOARD, CLIMBS[0], ANGLE);

    // 90 is V6: no grade to crowd:3.
    await db.insert(boardClimbGrades).values(crowdGrade(CLIMBS[0], 90));
    expect(await dirtyKeys()).toEqual([key]);
    await settleAndRun();
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBe(3);

    // Still rounds to 90: the same bonus, no key.
    await db.update(boardClimbGrades).set({ localGrade: 90.4 }).where(gradeRowOf(CLIMBS[0]));
    expect(await dirtyKeys()).toEqual([]);

    // A grade nobody trusts is no grade: crowd:3 to none:0.
    await db.update(boardClimbGrades).set({ confidence: 'setter_only' }).where(gradeRowOf(CLIMBS[0]));
    expect(await dirtyKeys()).toEqual([key]);
    await settleAndRun();
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBeUndefined();

    // Deleting an untrusted grade changes nothing.
    await db.delete(boardClimbGrades).where(gradeRowOf(CLIMBS[0]));
    expect(await dirtyKeys()).toEqual([]);
  });

  it('writes the key with no send yet, and the worker drops it without a row', async () => {
    // No send filter: a worker page may hold the first send's fact uncommitted (dirty-race.test.ts).
    await nameTestGrades(BOARD);
    await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 0, status: 'attempt' });
    await settleAndRun();
    await db.insert(boardClimbGrades).values({ ...crowdGrade(CLIMBS[1], 96), confidence: 'provisional' });
    expect(await dirtyKeys()).toEqual([gradeGroupKey(BOARD, CLIMBS[1], ANGLE)]);
    await settleAndRun();
    expect(await dirtyKeys()).toEqual([]);
    expect((await ledgerRows()).filter((row) => row.kind === 'climb_strength')).toEqual([]);
  });

  it('rounds a tie half to even, as strengthGradeFor does', async () => {
    await nameTestGrades(BOARD);
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    // 91 is V8: crowd:4.
    await db.insert(boardClimbGrades).values(crowdGrade(CLIMBS[0], 91));
    await settleAndRun();
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBe(4);

    // 90.5 rounds to 90 (V6, crowd:3); rounding the tie up would keep 91 and write nothing.
    await db.update(boardClimbGrades).set({ localGrade: 90.5 }).where(gradeRowOf(CLIMBS[0]));
    expect(await dirtyKeys()).toEqual([gradeGroupKey(BOARD, CLIMBS[0], ANGLE)]);
    await settleAndRun();
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBe(3);

    // 89.5 rounds to 90 as well: no move.
    await db.update(boardClimbGrades).set({ localGrade: 89.5 }).where(gradeRowOf(CLIMBS[0]));
    expect(await dirtyKeys()).toEqual([]);
  });

  it('names the old and the new climb-angle when an update moves the row', async () => {
    await nameTestGrades(BOARD);
    await db.insert(boardClimbGrades).values(crowdGrade(CLIMBS[0], 90));
    await takeDirtyKeys();

    // The bonus is the same on both sides; the key moved, so both are named.
    await db
      .update(boardClimbGrades)
      .set({ angle: ANGLE + 5 })
      .where(gradeRowOf(CLIMBS[0]));
    expect(await takeDirtyKeys()).toEqual(
      [gradeGroupKey(BOARD, CLIMBS[0], ANGLE), gradeGroupKey(BOARD, CLIMBS[0], ANGLE + 5)].sort(),
    );
    await db.update(boardClimbGrades).set({ climbUuid: CLIMBS[1] }).where(gradeRowOf(CLIMBS[0]));
    expect(await takeDirtyKeys()).toEqual(
      [gradeGroupKey(BOARD, CLIMBS[0], ANGLE + 5), gradeGroupKey(BOARD, CLIMBS[1], ANGLE + 5)].sort(),
    );
  });

  it('reads a MoonBoard catalogue benchmark, and a NaN one as no grade', async () => {
    await nameTestGrades(MOONBOARD);
    await insertMoonSendFact();
    const statsRow = and(eq(boardClimbStats.boardType, MOONBOARD), eq(boardClimbStats.climbUuid, MOON_CLIMB));
    const key = gradeGroupKey(MOONBOARD, MOON_CLIMB, ANGLE);
    try {
      await db.insert(boardClimbStats).values({
        boardType: MOONBOARD,
        climbUuid: MOON_CLIMB,
        angle: ANGLE,
        benchmarkDifficulty: 90,
      });
      expect(await takeDirtyKeys()).toEqual([key]);

      // A stats write that leaves the benchmark alone, as every tick save's recompute does.
      await db.update(boardClimbStats).set({ ascensionistCount: 7 }).where(statsRow);
      expect(await dirtyKeys()).toEqual([]);

      // NaN is no grade (D11): catalogue:3 to none:0, and NaN to NaN is no change.
      await db.update(boardClimbStats).set({ benchmarkDifficulty: Number.NaN }).where(statsRow);
      expect(await takeDirtyKeys()).toEqual([key]);
      await db.update(boardClimbStats).set({ benchmarkDifficulty: Number.NaN }).where(statsRow);
      expect(await dirtyKeys()).toEqual([]);
    } finally {
      await removeMoonRows();
    }
  });

  it('reads the MoonBoard benchmark behind a crowd row, and a source move alone writes the key', async () => {
    await nameTestGrades(MOONBOARD);
    await insertMoonSendFact();
    const moonGradeRow = and(eq(boardClimbGrades.boardType, MOONBOARD), eq(boardClimbGrades.climbUuid, MOON_CLIMB));
    const key = gradeGroupKey(MOONBOARD, MOON_CLIMB, ANGLE);
    try {
      await db
        .insert(boardClimbStats)
        .values({ boardType: MOONBOARD, climbUuid: MOON_CLIMB, angle: ANGLE, benchmarkDifficulty: 90 });
      await takeDirtyKeys();

      // catalogue:3 to crowd:3: the same bonus from another source.
      await db.insert(boardClimbGrades).values(crowdGrade(MOON_CLIMB, 90, MOONBOARD));
      expect(await takeDirtyKeys()).toEqual([key]);
      // An untrusted crowd row falls back to the benchmark: crowd:3 to catalogue:3.
      await db.update(boardClimbGrades).set({ confidence: 'setter_only' }).where(moonGradeRow);
      expect(await takeDirtyKeys()).toEqual([key]);
      // Deleting it leaves the benchmark in charge, as it already was.
      await db.delete(boardClimbGrades).where(moonGradeRow);
      expect(await dirtyKeys()).toEqual([]);
      // Deleting a trusted crowd row hands the grade back to the benchmark: crowd:5 to catalogue:3.
      await db.insert(boardClimbGrades).values(crowdGrade(MOON_CLIMB, 96, MOONBOARD));
      await takeDirtyKeys();
      await db.delete(boardClimbGrades).where(moonGradeRow);
      expect(await takeDirtyKeys()).toEqual([key]);
    } finally {
      await removeMoonRows();
    }
  });

  it('runs both trigger functions as SECURITY DEFINER with a pinned search_path', async () => {
    const rows = (await db.execute(sql`
      SELECT proname, prosecdef, proconfig FROM pg_proc
      WHERE proname IN ('log_contribution_grade_change', 'log_contribution_alias_change')
      ORDER BY proname
    `)) as unknown as Array<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>;
    expect(
      rows.map(({ proname, prosecdef, proconfig }) => ({
        proname,
        prosecdef,
        config: proconfig?.map((setting) => setting.replace(/\s+/g, '')),
      })),
    ).toEqual([
      { proname: 'log_contribution_alias_change', prosecdef: true, config: ['search_path=public,pg_catalog'] },
      { proname: 'log_contribution_grade_change', prosecdef: true, config: ['search_path=public,pg_catalog'] },
    ]);
  });
});

describe('alias trigger', () => {
  const alias = (aliasUuid: string, canonicalUuid: string) => ({
    boardType: BOARD,
    aliasUuid,
    canonicalUuid,
    source: 'backfill',
  });
  const canonKeys = (...climbUuids: string[]) => climbUuids.map((climbUuid) => canonGroupKey(BOARD, climbUuid)).sort();
  const aliasOf = (aliasUuid: string) =>
    and(eq(boardClimbAliases.boardType, BOARD), eq(boardClimbAliases.aliasUuid, aliasUuid));

  it('names the alias climb and its resolved canonical climb, before and after', async () => {
    try {
      await db.insert(boardClimbAliases).values(alias(ALIAS_CLIMB, CLIMBS[0]));
      expect(await dirtyKeys()).toEqual(canonKeys(ALIAS_CLIMB, CLIMBS[0]));
      await db.delete(contributionDirty);

      // ALIAS_CLIMB now resolves two hops up, to CLIMBS[1].
      await db.insert(boardClimbAliases).values(alias(CLIMBS[0], CLIMBS[1]));
      expect(await dirtyKeys()).toEqual(canonKeys(CLIMBS[0], CLIMBS[1]));
      await db.delete(contributionDirty);

      await db.update(boardClimbAliases).set({ canonicalUuid: CLIMBS[2] }).where(aliasOf(CLIMBS[0]));
      expect(await dirtyKeys()).toEqual(canonKeys(CLIMBS[0], CLIMBS[1], CLIMBS[2]));
      await db.delete(contributionDirty);

      // A self-alias and an upsert that changes nothing write nothing.
      await db.insert(boardClimbAliases).values(alias(CLIMBS[1], CLIMBS[1]));
      await db.update(boardClimbAliases).set({ source: 'kilter' }).where(aliasOf(CLIMBS[0]));
      expect(await dirtyKeys()).toEqual([]);

      await db.delete(boardClimbAliases).where(aliasOf(CLIMBS[0]));
      expect(await dirtyKeys()).toEqual(canonKeys(CLIMBS[0], CLIMBS[2]));
    } finally {
      await db.delete(boardClimbAliases).where(inArray(boardClimbAliases.aliasUuid, [...CLIMBS, ALIAS_CLIMB]));
      await db.delete(contributionDirty);
    }
  });

  it('moves a tick two hops up the chain when the middle alias is re-pointed', async () => {
    try {
      await db.insert(boardClimbAliases).values(alias(CLIMBS[0], CLIMBS[1]));
      await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
      await settleAndRun();
      expect((await livePoints()).get(`${SETTERS[1]}:setting_early`)).toBe(3);

      // 0298 re-logs only the ticks on CLIMBS[1]; the canon keys reach the one on CLIMBS[0].
      await db.insert(boardClimbAliases).values(alias(CLIMBS[1], CLIMBS[2]));
      await settleAndRun();

      const [fact] = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
      expect([fact.climbUuid, fact.canonicalClimbUuid]).toEqual([CLIMBS[0], CLIMBS[2]]);
      const points = await livePoints();
      expect(points.get(`${SETTERS[1]}:setting_early`)).toBeUndefined();
      expect(points.get(`${SETTERS[2]}:setting_early`)).toBe(3);
      expect(await dirtyKeys()).toEqual([]);
    } finally {
      await db.delete(boardClimbAliases).where(inArray(boardClimbAliases.aliasUuid, [...CLIMBS]));
      await db.delete(contributionDirty);
    }
  });

  it('moves first beta to an earlier Aurora video on an alias that holds no tick', async () => {
    const climbUuid = CLIMBS[2];
    const betaRows = async () =>
      (await ledgerRows())
        .filter((row) => row.kind.startsWith('help_beta_'))
        .map((row) => [row.userId, row.kind, row.revoked, row.revokeReason]);
    try {
      const tickUuid = await insertPastSend({ climbUuid, daysAgo: 1 });
      await postUserBeta({
        boardType: BOARD,
        climbUuid,
        link: 'https://www.instagram.com/reel/CpTriggerBeta1/',
        tickUuid,
        boardId: null,
        angle: ANGLE,
        thumbnail: 'https://example.com/thumb.jpg',
        foreignUsername: null,
        createdAt: new Date(Date.now() - 60_000).toISOString(),
        createdByUserId: SENDER,
      });
      await settleAndRun();
      expect(await betaRows()).toEqual([[SENDER, 'help_beta_first', false, null]]);

      // An older Aurora video on a duplicate climb. No writer hook names it, and no tick sits on the duplicate.
      await db.insert(boardBetaLinks).values({
        boardType: BOARD,
        climbUuid: ALIAS_CLIMB,
        link: 'https://www.instagram.com/p/CpTriggerAurora/',
        foreignUsername: 'upstream',
        angle: ANGLE,
        isListed: true,
        createdAt: '2020-01-01 00:00:00.000000',
      });
      expect(await dirtyKeys()).toEqual([]);

      // The alias makes the duplicate a member, so its video is first on the canonical climb.
      await db.insert(boardClimbAliases).values(alias(ALIAS_CLIMB, climbUuid));
      await settleAndRun();
      expect(await betaRows()).toEqual([
        [SENDER, 'help_beta_alternative', false, null],
        [SENDER, 'help_beta_first', true, 'corrected'],
      ]);
      expect(await dirtyKeys()).toEqual([]);
    } finally {
      await db.delete(boardClimbAliases).where(aliasOf(ALIAS_CLIMB));
      await db.delete(contributionDirty);
    }
  });
});
