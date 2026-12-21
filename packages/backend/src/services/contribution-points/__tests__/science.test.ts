/**
 * The science rules the worker reads beyond the plain send (`science-alignment.md`
 * 1.2-1.3, 6.2-6.4), end to end on the test Postgres:
 *
 * - an imported send logged earlier makes a later native send "not first",
 *   whether it arrives before or after the native send, a Kilter-detached
 *   one is ignored, and deleting or detaching it gives the first send back;
 * - a backdated native log becomes the first send (pick order is `climbed_at`);
 * - a week with only an attempt is active, and an `only_me` send earns nothing;
 * - an alias moves a tick to its canonical climb once a `canon:` key re-syncs it;
 * - strength reads the current grade, and a `grade:` key reprices it;
 * - a `climb_state:` key revokes the rows on a hidden climb.
 *
 * The writers of `canon:`, `grade:` and `climb_state:` keys land with the
 * hooks (#8409 PR 4); here the tests drop the keys themselves.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  boardClimbAliases,
  boardClimbGrades,
  boardClimbs,
  boardDifficultyGrades,
  boardseshTicks,
  contentPrivacy,
  contributionDirty,
  contributionSendBlockers,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import { canonGroupKey, climbStateGroupKey, gradeGroupKey } from '@boardsesh/contribution-points';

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
  dirtyKeys,
  insertPastSend,
  ledgerRows,
  livePoints,
  resetLedger,
  seedAccountsAndClimbs,
  SENDER,
  SETTERS,
  settleAndRun,
  STRENGTH_TEST_GRADES,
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
    // earned_at is the new first send's own server time (spec 1.3), not the replaced row's.
    const [backdatedFact] = await db
      .select({ createdAt: contributionTickFacts.createdAt })
      .from(contributionTickFacts)
      .where(eq(contributionTickFacts.tickUuid, backdated));
    expect(firstSends[0].earnedAt.getTime()).toBe(backdatedFact.createdAt.getTime());
    expect((await liveRowsOf('setting_early')).map((row) => row.tickUuid)).toEqual([backdated]);
    const revoked = (await ledgerRows()).filter((row) => row.revoked);
    expect(revoked.map((row) => [row.kind, row.tickUuid === backdated, row.revokeReason])).toEqual([
      ['climb_first_send', false, 'superseded'],
      ['setting_early', false, 'superseded'],
    ]);
  });

  it('gives the first send back when the earlier import is deleted or Kilter-detached', async () => {
    const native = await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 1 });
    await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 1 });
    await settleAndRun();
    const imported = { daysAgo: 0, climbedDaysAgo: 30 };
    const deleted = await insertPastSend({ ...imported, climbUuid: CLIMBS[0], origin: 'aurora_pull' });
    const detached = await insertPastSend({ ...imported, climbUuid: CLIMBS[1], origin: 'kilter_pull' });
    await settleAndRun();
    expect(new Set(await blockerUuids())).toEqual(new Set([deleted, detached]));
    expect((await livePoints()).get(`${SENDER}:climb_first_send`)).toBeUndefined();

    await db.delete(boardseshTicks).where(eq(boardseshTicks.uuid, deleted));
    await db
      .update(boardseshTicks)
      .set({ kilterDetachedAt: sql`now() AT TIME ZONE 'UTC'` })
      .where(eq(boardseshTicks.uuid, detached));
    const summary = await settleAndRun();

    expect(await blockerUuids()).toEqual([]);
    // Both climbs pay their first send and their setter again: the four revoked rows come back.
    expect([summary.inserted, summary.restored]).toEqual([0, 4]);
    // Rows come back ordered by source id, the climb.
    expect((await liveRowsOf('climb_first_send')).map((row) => row.climbUuid)).toEqual([CLIMBS[0], CLIMBS[1]]);
    expect((await liveRowsOf('climb_first_send')).find((row) => row.climbUuid === CLIMBS[0])?.tickUuid).toBe(native);
    const points = await livePoints();
    expect([points.get(`${SETTERS[0]}:setting_early`), points.get(`${SETTERS[1]}:setting_early`)]).toEqual([3, 3]);
  });
});

describe('what earns: attempts and audiences', () => {
  it('counts a week with only an attempt as active, with no first send', async () => {
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0, status: 'attempt' });
    await settleAndRun();

    expect((await ledgerRows()).filter((row) => !row.revoked).map((row) => [row.userId, row.kind, row.points])).toEqual(
      [[SENDER, 'climb_participation', 5]],
    );
  });

  it('pays nothing for an only_me send, and still pays the public one beside it', async () => {
    const hidden = await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await db.update(boardseshTicks).set({ quality: 3 }).where(eq(boardseshTicks.uuid, hidden));
    await db
      .insert(contentPrivacy)
      .values({ entityType: 'tick', entityId: hidden, ownerId: SENDER, audience: 'only_me' });
    await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 0 });
    try {
      await settleAndRun();
      const live = (await ledgerRows()).filter((row) => !row.revoked);
      // No climbing, rating or setter rank from the hidden send; the public send earns all of its own.
      expect(live.filter((row) => row.climbUuid === CLIMBS[0] || row.tickUuid === hidden)).toEqual([]);
      expect(live.map((row) => [row.userId, row.kind, row.climbUuid])).toEqual([
        [SENDER, 'climb_first_send', CLIMBS[1]],
        [SENDER, 'climb_participation', CLIMBS[1]],
        [SETTERS[1], 'setting_early', CLIMBS[1]],
      ]);
    } finally {
      await db.delete(contentPrivacy).where(eq(contentPrivacy.entityId, hidden));
    }
  });

  it('pays no rating for a managed send’s prefilled opinion, and pays it once the opinion is its own', async () => {
    const managed = await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await db
      .update(boardseshTicks)
      .set({ quality: 4, difficulty: 20, opinionManaged: true })
      .where(eq(boardseshTicks.uuid, managed));
    await settleAndRun();

    const [fact] = await db
      .select({ opinionManaged: contributionTickFacts.opinionManaged, quality: contributionTickFacts.quality })
      .from(contributionTickFacts)
      .where(eq(contributionTickFacts.tickUuid, managed));
    expect(fact).toEqual({ opinionManaged: true, quality: 4 });
    const senderKinds = async () =>
      (await ledgerRows()).filter((row) => !row.revoked && row.userId === SENDER).map((row) => row.kind);
    // The send still earns; the prefilled fields earn nothing.
    expect(await senderKinds()).toEqual(['climb_first_send', 'climb_participation']);

    await db.update(boardseshTicks).set({ opinionManaged: false }).where(eq(boardseshTicks.uuid, managed));
    await settleAndRun();
    expect((await senderKinds()).filter((kind) => kind.startsWith('help_rating')).sort()).toEqual([
      'help_rating_grade',
      'help_rating_grade_scarce',
      'help_rating_quality',
      'help_rating_quality_scarce',
    ]);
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
    // The alias trigger (0385) names the alias climb and the climb it now resolves to.
    expect(await dirtyKeys()).toEqual([canonGroupKey(BOARD, ALIAS_CLIMB), canonGroupKey(BOARD, CLIMBS[0])].sort());
    await settleAndRun();

    const [fact] = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
    expect([fact.climbUuid, fact.canonicalClimbUuid]).toEqual([ALIAS_CLIMB, CLIMBS[0]]);
    const firstSends = await liveRowsOf('climb_first_send');
    expect(firstSends.map((row) => row.climbUuid)).toEqual([CLIMBS[0]]);
    expect((await livePoints()).get(`${SETTERS[0]}:setting_early`)).toBe(3);
    expect(await db.select().from(contributionDirty)).toEqual([]);
  });

  it('pays strength from the current grade and reprices it from a grade key', async () => {
    await db
      .insert(boardDifficultyGrades)
      .values(
        [...STRENGTH_TEST_GRADES].map(([difficulty, boulderName]) => ({ boardType: BOARD, difficulty, boulderName })),
      )
      .onConflictDoUpdate({
        target: [boardDifficultyGrades.boardType, boardDifficultyGrades.difficulty],
        set: { boulderName: sql`excluded.boulder_name` },
      });
    await db.insert(boardClimbGrades).values({
      boardType: BOARD,
      climbUuid: CLIMBS[0],
      angle: ANGLE,
      localGrade: 90,
      confidence: 'confirmed',
      modelVersion: 'test',
      coeffVersion: 'test',
    });
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 0 });
    await settleAndRun();
    // 90 maps to V6: floor(6 / 2) = 3.
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBe(3);

    await db
      .update(boardClimbGrades)
      .set({ localGrade: 96 })
      .where(and(eq(boardClimbGrades.boardType, BOARD), eq(boardClimbGrades.climbUuid, CLIMBS[0])));
    // The grade trigger (0385) saw the bonus move at a climb-angle with a send.
    expect(await dirtyKeys()).toEqual([gradeGroupKey(BOARD, CLIMBS[0], ANGLE)]);
    await settleAndRun();

    // 96 maps to V10: floor(10 / 2) = 5, the cap.
    expect((await livePoints()).get(`${SENDER}:climb_strength`)).toBe(5);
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
