/**
 * The science rules the worker reads beyond the plain send (`science-alignment.md`
 * 1.2-1.3, 6.2-6.4), end to end on the test Postgres:
 *
 * - an imported send logged earlier makes a later native send "not first",
 *   whether it arrives before or after the native send, and a Kilter-detached
 *   one is ignored;
 * - a backdated native log becomes the first send (pick order is `climbed_at`);
 * - an alias moves a tick to its canonical climb once a `canon:` key re-syncs it;
 * - strength reads the current grade, and a `grade:` key reprices it;
 * - a `climb_state:` key revokes the rows on a hidden climb.
 *
 * The writers of `canon:`, `grade:` and `climb_state:` keys land with the
 * hooks (#8409 PR 4); here the tests drop the keys themselves.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray } from 'drizzle-orm';
import {
  boardClimbAliases,
  boardClimbGrades,
  boardClimbs,
  boardDifficultyGrades,
  contributionDirty,
  contributionSendBlockers,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import {
  canonGroupKey,
  climbStateGroupKey,
  gradeBonusForV,
  gradeGroupKey,
  vGradeOf,
} from '@boardsesh/contribution-points';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import {
  ALIAS_CLIMB,
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  insertPastSend,
  ledgerRows,
  livePoints,
  resetLedger,
  seedAccountsAndClimbs,
  SENDER,
  SETTERS,
  settleAndRun,
} from './fixtures';

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

async function liveRowsOf(kind: string) {
  return (await ledgerRows()).filter((row) => row.kind === kind && !row.revoked);
}

async function blockerUuids() {
  const rows = await db.select({ tickUuid: contributionSendBlockers.tickUuid }).from(contributionSendBlockers);
  return rows.map((row) => row.tickUuid).sort();
}

describe('first sends and imported history', () => {
  it('takes the first send back when an earlier import arrives after it', async () => {
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 1 });
    await settleAndRun();
    expect((await livePoints()).get(`${SETTERS[0]}:setting_early`)).toBe(3);

    const imported = await insertPastSend({
      climbUuid: CLIMBS[0],
      daysAgo: 0,
      climbedDaysAgo: 30,
      origin: 'aurora_pull',
    });
    await settleAndRun();

    expect(await blockerUuids()).toEqual([imported]);
    const points = await livePoints();
    // The climber's first send of the climb is the import: it never earns, and it takes no setter rank.
    expect(points.get(`${SENDER}:climb_first_send`)).toBeUndefined();
    expect(points.get(`${SETTERS[0]}:setting_early`)).toBeUndefined();
    expect(points.get(`${SENDER}:climb_participation`)).toBe(5);
    const revoked = (await ledgerRows()).filter((row) => row.revoked);
    expect(revoked.map((row) => [row.kind, row.revokeReason])).toEqual([
      ['climb_first_send', 'corrected'],
      ['setting_early', 'corrected'],
    ]);
  });

  it('copies an import already on the climb when the first native send lands', async () => {
    const imported = await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 30, origin: 'kilter_pull' });
    await settleAndRun();
    // No native send on the pair yet, so nothing is copied and nothing changes.
    expect(await blockerUuids()).toEqual([]);

    await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 0 });
    await settleAndRun();

    expect(await blockerUuids()).toEqual([imported]);
    const points = await livePoints();
    expect(points.get(`${SENDER}:climb_first_send`)).toBeUndefined();
    expect(points.get(`${SETTERS[1]}:setting_early`)).toBeUndefined();
  });

  it('ignores Kilter-detached ticks, native or imported', async () => {
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 1, origin: 'kilter_pull', kilterDetached: true });
    await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 1, kilterDetached: true });
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await settleAndRun();

    const facts = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
    expect(facts.map((fact) => fact.canonicalClimbUuid)).toEqual([CLIMBS[0]]);
    expect(await blockerUuids()).toEqual([]);
    expect((await livePoints()).get(`${SENDER}:climb_first_send`)).toBe(5);
  });

  it('moves the first send to a backdated native log', async () => {
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await settleAndRun();
    const backdated = await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0, climbedDaysAgo: 10 });
    await settleAndRun();

    const firstSends = await liveRowsOf('climb_first_send');
    expect(firstSends.map((row) => row.tickUuid)).toEqual([backdated]);
    expect((await liveRowsOf('setting_early')).map((row) => row.tickUuid)).toEqual([backdated]);
  });
});

describe('climb state and catalogue changes', () => {
  it('re-syncs an aliased climb’s ticks onto the canonical climb from a canon key', async () => {
    await insertPastSend({ climbUuid: ALIAS_CLIMB, daysAgo: 0 });
    await settleAndRun();
    // The alias climb has no catalogue row, so its send fails the climb filter.
    expect((await livePoints()).get(`${SENDER}:climb_first_send`)).toBeUndefined();

    await db.insert(boardClimbAliases).values({
      boardType: BOARD,
      aliasUuid: ALIAS_CLIMB,
      canonicalUuid: CLIMBS[0],
      source: 'backfill',
    });
    await db.insert(contributionDirty).values({ groupKey: canonGroupKey(BOARD, CLIMBS[0]), reason: 'alias' });
    await settleAndRun();

    const [fact] = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
    expect([fact.climbUuid, fact.canonicalClimbUuid]).toEqual([ALIAS_CLIMB, CLIMBS[0]]);
    const firstSends = await liveRowsOf('climb_first_send');
    expect(firstSends.map((row) => row.climbUuid)).toEqual([CLIMBS[0]]);
    expect((await livePoints()).get(`${SETTERS[0]}:setting_early`)).toBe(3);
    expect(await db.select().from(contributionDirty)).toEqual([]);
  });

  it('pays strength from the current grade and reprices it from a grade key', async () => {
    const difficulties = [20, 26];
    await db
      .insert(boardDifficultyGrades)
      .values(
        difficulties.map((difficulty) => ({ boardType: BOARD, difficulty, boulderName: `test/V${difficulty - 14}` })),
      )
      .onConflictDoNothing();
    const names = await db
      .select()
      .from(boardDifficultyGrades)
      .where(and(eq(boardDifficultyGrades.boardType, BOARD), inArray(boardDifficultyGrades.difficulty, difficulties)));
    const bonusAt = (difficulty: number) =>
      gradeBonusForV(vGradeOf(names.find((row) => row.difficulty === difficulty)?.boulderName ?? null));
    await db.insert(boardClimbGrades).values({
      boardType: BOARD,
      climbUuid: CLIMBS[0],
      angle: ANGLE,
      localGrade: 20,
      confidence: 'confirmed',
      modelVersion: 'test',
      coeffVersion: 'test',
    });
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await settleAndRun();
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBe(bonusAt(20) || undefined);

    await db
      .update(boardClimbGrades)
      .set({ localGrade: 26 })
      .where(and(eq(boardClimbGrades.boardType, BOARD), eq(boardClimbGrades.climbUuid, CLIMBS[0])));
    await db.insert(contributionDirty).values({ groupKey: gradeGroupKey(BOARD, CLIMBS[0], ANGLE), reason: 'grade' });
    await settleAndRun();

    expect(bonusAt(26)).toBeGreaterThan(bonusAt(20));
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBe(bonusAt(26));
    expect(await liveRowsOf('climb_strength')).toHaveLength(1);
  });

  it('revokes the rows on a climb hidden after they were paid, from a climb_state key', async () => {
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 0 });
    await settleAndRun();

    await db.update(boardClimbs).set({ isHidden: true }).where(eq(boardClimbs.uuid, CLIMBS[0]));
    await db.insert(contributionDirty).values({ groupKey: climbStateGroupKey(BOARD, CLIMBS[0]), reason: 'hidden' });
    await settleAndRun();

    const revoked = (await ledgerRows()).filter((row) => row.revoked);
    expect(revoked.map((row) => [row.userId, row.kind, row.climbUuid, row.revokeReason])).toEqual([
      [SENDER, 'climb_first_send', CLIMBS[0], 'climb_hidden'],
      // The week stays active through the other climb's send: the row moves to it.
      [SENDER, 'climb_participation', CLIMBS[0], 'superseded'],
      [SETTERS[0], 'setting_early', CLIMBS[0], 'climb_hidden'],
    ]);
    const points = await livePoints();
    expect(points.get(`${SENDER}:climb_first_send`)).toBe(5);
    expect(points.get(`${SENDER}:climb_participation`)).toBe(5);
    expect(points.get(`${SETTERS[1]}:setting_early`)).toBe(3);
    // The climb_state key and the bucket keys it wrote are all drained.
    expect(await db.select().from(contributionDirty)).toEqual([]);
  });
});
