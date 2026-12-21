/**
 * The 0385 triggers (`science-alignment.md` 6.3, 6.4), on the real test
 * Postgres: the catalogue writes that never reach logbook_changes still drop
 * the key the worker needs, and only when it can matter.
 *
 * - `grade:` when a climb-angle with a send fact gets a different strength
 *   bonus or bonus source, from board_climb_grades or a MoonBoard catalogue
 *   benchmark (NaN included, D11);
 * - `canon:` for the alias climb and the climb it resolves to, before and
 *   after, so a tick two hops up the alias chain moves with the re-point.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  boardClimbAliases,
  boardClimbGrades,
  boardClimbStats,
  boardDifficultyGrades,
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
  livePoints,
  resetLedger,
  seedAccountsAndClimbs,
  SENDER,
  SETTERS,
  settleAndRun,
  STRENGTH_TEST_GRADES,
} from './fixtures';

const MOONBOARD = 'moonboard';
const MOON_CLIMB = 'cp-moon-climb';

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

async function nameTestGrades(boardType: string) {
  await db
    .insert(boardDifficultyGrades)
    .values([...STRENGTH_TEST_GRADES].map(([difficulty, boulderName]) => ({ boardType, difficulty, boulderName })))
    .onConflictDoUpdate({
      target: [boardDifficultyGrades.boardType, boardDifficultyGrades.difficulty],
      set: { boulderName: sql`excluded.boulder_name` },
    });
}

const gradeRowOf = (climbUuid: string) =>
  and(eq(boardClimbGrades.boardType, BOARD), eq(boardClimbGrades.climbUuid, climbUuid));

describe('grade trigger', () => {
  it('writes a grade key only when the bonus or its source moves at a climb-angle with a send', async () => {
    await nameTestGrades(BOARD);
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await settleAndRun();
    const key = gradeGroupKey(BOARD, CLIMBS[0], ANGLE);

    // 90 is V6: no grade to crowd:3.
    await db.insert(boardClimbGrades).values({
      boardType: BOARD,
      climbUuid: CLIMBS[0],
      angle: ANGLE,
      localGrade: 90,
      confidence: 'confirmed',
      modelVersion: 'test',
      coeffVersion: 'test',
    });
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

  it('writes nothing for a climb-angle with no send fact', async () => {
    await nameTestGrades(BOARD);
    await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 0, status: 'attempt' });
    await settleAndRun();
    await db.insert(boardClimbGrades).values({
      boardType: BOARD,
      climbUuid: CLIMBS[1],
      angle: ANGLE,
      localGrade: 96,
      confidence: 'provisional',
      modelVersion: 'test',
      coeffVersion: 'test',
    });
    expect(await dirtyKeys()).toEqual([]);
  });

  it('reads a MoonBoard catalogue benchmark, and a NaN one as no grade', async () => {
    await nameTestGrades(MOONBOARD);
    await db.insert(contributionTickFacts).values({
      tickUuid: 'cp-moon-tick',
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
    const statsRow = and(eq(boardClimbStats.boardType, MOONBOARD), eq(boardClimbStats.climbUuid, MOON_CLIMB));
    const key = gradeGroupKey(MOONBOARD, MOON_CLIMB, ANGLE);
    try {
      await db.insert(boardClimbStats).values({
        boardType: MOONBOARD,
        climbUuid: MOON_CLIMB,
        angle: ANGLE,
        benchmarkDifficulty: 90,
      });
      expect(await dirtyKeys()).toEqual([key]);
      await db.delete(contributionDirty);

      // A stats write that leaves the benchmark alone, as every tick save's recompute does.
      await db.update(boardClimbStats).set({ ascensionistCount: 7 }).where(statsRow);
      expect(await dirtyKeys()).toEqual([]);

      // NaN is no grade (D11): catalogue:3 to none:0, and NaN to NaN is no change.
      await db.update(boardClimbStats).set({ benchmarkDifficulty: Number.NaN }).where(statsRow);
      expect(await dirtyKeys()).toEqual([key]);
      await db.delete(contributionDirty);
      await db.update(boardClimbStats).set({ benchmarkDifficulty: Number.NaN }).where(statsRow);
      expect(await dirtyKeys()).toEqual([]);
    } finally {
      await db.delete(boardClimbStats).where(statsRow);
      await db.delete(contributionTickFacts).where(eq(contributionTickFacts.tickUuid, 'cp-moon-tick'));
      await db.delete(boardDifficultyGrades).where(eq(boardDifficultyGrades.boardType, MOONBOARD));
      await db.delete(contributionDirty);
    }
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
});
