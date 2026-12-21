/**
 * The outbox keys worked in pages (`science-alignment.md` 6.2-6.4), with the
 * page sizes shrunk so a three-fact climb takes three pages:
 *
 * - a `climb_state:` walk and a `canon:` walk finish across pages and drain;
 * - a third paged key waits for the next page, and a backlog of 500 paged
 *   keys never holds back the keys behind it;
 * - the walk's cursor survives the page only where no writer bumped the key
 *   since the page read it; a writer's reset restarts the walk;
 * - a climb with no catalogue row loses its rating and setting rows too;
 * - scarcity reaches a rater pushed down by two older raters in one page.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import {
  boardClimbAliases,
  boardClimbs,
  boardseshTicks,
  contributionDirty,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import { canonGroupKey, climberWeekGroupKey, climbStateGroupKey, isoWeek } from '@boardsesh/contribution-points';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { waitForLogbookFeedHorizon } from '../../../__tests__/logbook-feed-horizon';
import { cursorOf, DEFAULT_CONTRIBUTION_PAGE_SIZES, keepPagedKey, type ContributionPageSizes } from '../outbox-pages';
import { runContributionPage } from '../tail';
import {
  ALIAS_CLIMB,
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  insertPastSend,
  ledgerRows,
  resetLedger,
  seedAccountsAndClimbs,
  SENDER,
  SETTERS,
  settleAndRun,
} from './fixtures';

const ONE_AT_A_TIME: ContributionPageSizes = { climbStateFacts: 1, canonTicks: 1, pagedKeys: 2 };
/** Raters for the scarcity case; created here, removed in afterAll. */
const RATERS = Array.from({ length: 12 }, (_, index) => `cp-rater-${String(index).padStart(2, '0')}`);

beforeAll(async () => {
  await setupWorkerDatabase();
  await db
    .insert(users)
    .values(
      RATERS.map((id) => ({ id, email: `${id}@test.com`, name: id, createdAt: sql`now()`, updatedAt: sql`now()` })),
    )
    .onConflictDoNothing();
});

beforeEach(async () => {
  await db.delete(boardseshTicks).where(inArray(boardseshTicks.userId, RATERS));
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await db.delete(boardseshTicks).where(inArray(boardseshTicks.userId, RATERS));
  await resetLedger();
  await db.delete(users).where(inArray(users.id, [...ALL_USERS, ...RATERS]));
});

async function outbox() {
  return db.select().from(contributionDirty).orderBy(asc(contributionDirty.seq));
}

async function liveKinds() {
  return (await ledgerRows()).filter((row) => !row.revoked).map((row) => `${row.userId}:${row.kind}`);
}

/** Three sends on the first climb, a week apart, so the walk has three facts and three weeks. */
async function threeWeeksOnFirstClimb() {
  for (const daysAgo of [0, 7, 14]) {
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo });
  }
  await settleAndRun();
}

describe('paged climb_state and canon keys', () => {
  it('walks a hidden climb one fact per page and drains the outbox', async () => {
    await threeWeeksOnFirstClimb();
    expect(await liveKinds()).toContain(`${SETTERS[0]}:setting_early`);

    await db.update(boardClimbs).set({ isHidden: true }).where(eq(boardClimbs.uuid, CLIMBS[0]));
    await db.insert(contributionDirty).values({ groupKey: climbStateGroupKey(BOARD, CLIMBS[0]), reason: 'hidden' });
    const summary = await settleAndRun({}, ONE_AT_A_TIME);

    // Three fact pages, one more that finds the walk done, then the bucket keys it wrote.
    expect(summary.pages).toBeGreaterThanOrEqual(4);
    expect(await liveKinds()).toEqual([]);
    expect(await outbox()).toEqual([]);
  });

  it('re-syncs an aliased climb one tick per page', async () => {
    for (const daysAgo of [0, 7, 14]) {
      await insertPastSend({ climbUuid: ALIAS_CLIMB, daysAgo });
    }
    await settleAndRun();
    await db
      .insert(boardClimbAliases)
      .values({ boardType: BOARD, aliasUuid: ALIAS_CLIMB, canonicalUuid: CLIMBS[0], source: 'backfill' });
    // The alias trigger (0385) writes the canon keys; no writer has to.
    expect((await outbox()).map((entry) => entry.groupKey)).toContain(canonGroupKey(BOARD, CLIMBS[0]));
    const summary = await settleAndRun({}, ONE_AT_A_TIME);

    expect(summary.pages).toBeGreaterThanOrEqual(3);
    const facts = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
    expect(facts.map((fact) => fact.canonicalClimbUuid)).toEqual([CLIMBS[0], CLIMBS[0], CLIMBS[0]]);
    expect(await liveKinds()).toContain(`${SETTERS[0]}:setting_early`);
    expect(await outbox()).toEqual([]);
  });

  it('leaves a third paged key for the next page', async () => {
    await threeWeeksOnFirstClimb();
    await db
      .insert(contributionDirty)
      .values(CLIMBS.map((climbUuid) => ({ groupKey: climbStateGroupKey(BOARD, climbUuid), reason: 'test' })));
    await waitForLogbookFeedHorizon();
    const first = await runContributionPage(db, { ...DEFAULT_CONTRIBUTION_PAGE_SIZES, pagedKeys: 2 });

    expect(first.hasMore).toBe(true);
    const waiting = (await outbox()).map((entry) => entry.groupKey);
    expect(waiting).toContain(climbStateGroupKey(BOARD, CLIMBS[2]));
    expect(waiting).not.toContain(climbStateGroupKey(BOARD, CLIMBS[0]));
    expect(waiting).not.toContain(climbStateGroupKey(BOARD, CLIMBS[1]));

    await settleAndRun();
    expect(await outbox()).toEqual([]);
  });

  it('works the keys behind a backlog of 500 paged keys in the same page', async () => {
    await threeWeeksOnFirstClimb();
    const backlog = Array.from({ length: 500 }, (_, index) =>
      climbStateGroupKey(BOARD, `cp-climb-backlog-${String(index).padStart(3, '0')}`),
    );
    await db.insert(contributionDirty).values(backlog.map((groupKey) => ({ groupKey, reason: 'test' })));
    const [fact] = await db.select({ createdAt: contributionTickFacts.createdAt }).from(contributionTickFacts).limit(1);
    const behind = climberWeekGroupKey(SENDER, isoWeek(fact.createdAt));
    await db.insert(contributionDirty).values({ groupKey: behind, reason: 'test' });
    await waitForLogbookFeedHorizon();
    await runContributionPage(db);

    const waiting = new Set((await outbox()).map((entry) => entry.groupKey));
    expect(waiting.has(behind)).toBe(false);
    expect(backlog.filter((groupKey) => waiting.has(groupKey))).toHaveLength(498);
    await db.delete(contributionDirty);
  });

  it('restarts the walk when a writer re-dirties the key mid-walk', async () => {
    await threeWeeksOnFirstClimb();
    const groupKey = climbStateGroupKey(BOARD, CLIMBS[0]);
    await db.insert(contributionDirty).values({ groupKey, reason: 'hidden' });
    await waitForLogbookFeedHorizon();
    await runContributionPage(db, ONE_AT_A_TIME);
    const [walked] = (await outbox()).filter((entry) => entry.groupKey === groupKey);
    const firstCursor = cursorOf(walked.reason);
    expect(firstCursor).not.toBeNull();

    // A writer bumps the key: its reason resets the walk.
    await db
      .insert(contributionDirty)
      .values({ groupKey, reason: 'unhidden' })
      .onConflictDoUpdate({
        target: contributionDirty.groupKey,
        set: { seq: sql`nextval(pg_get_serial_sequence('contribution_dirty', 'seq'))`, reason: sql`excluded.reason` },
      });
    await runContributionPage(db, ONE_AT_A_TIME);
    const [restarted] = (await outbox()).filter((entry) => entry.groupKey === groupKey);
    expect(cursorOf(restarted.reason)).toBe(firstCursor);
  });

  it('keeps a writer’s bump that lands between the page’s read and its continuation', async () => {
    const groupKey = climbStateGroupKey(BOARD, CLIMBS[0]);
    const [read] = await db.insert(contributionDirty).values({ groupKey, reason: 'hidden' }).returning();
    await db
      .update(contributionDirty)
      .set({ seq: sql`nextval(pg_get_serial_sequence('contribution_dirty', 'seq'))`, reason: 'unhidden' })
      .where(eq(contributionDirty.groupKey, groupKey));
    await db.transaction(async (transaction) => keepPagedKey(transaction, groupKey, read.seq, 'tick-b'));
    const [bumped] = await outbox();
    expect([bumped.reason, bumped.seq > read.seq]).toEqual(['unhidden', true]);

    // Untouched since the read: the page's clear deleted it, and the continuation writes it back.
    await db.delete(contributionDirty);
    await db.transaction(async (transaction) => keepPagedKey(transaction, groupKey, bumped.seq, 'tick-b'));
    const [kept] = await outbox();
    expect([kept.reason, kept.seq > bumped.seq]).toEqual(['cursor:tick-b', true]);
  });
});

describe('a climb with no catalogue row', () => {
  it('revokes the rating and setting rows on it, not only the climbing rows', async () => {
    const tickUuid = await insertPastSend({ climbUuid: CLIMBS[2], daysAgo: 0 });
    await db.update(boardseshTicks).set({ quality: 4 }).where(eq(boardseshTicks.uuid, tickUuid));
    await settleAndRun();
    expect(await liveKinds()).toEqual(
      expect.arrayContaining([`${SENDER}:help_rating_quality`, `${SETTERS[2]}:setting_early`]),
    );

    await db.delete(boardClimbs).where(eq(boardClimbs.uuid, CLIMBS[2]));
    await db.insert(contributionDirty).values({ groupKey: climbStateGroupKey(BOARD, CLIMBS[2]), reason: 'deleted' });
    await settleAndRun();

    expect(await liveKinds()).toEqual([]);
    const reasons = new Set((await ledgerRows()).map((row) => row.revokeReason));
    expect(reasons).toEqual(new Set(['climb_hidden']));
  });
});

describe('scarcity after several older raters land in one page', () => {
  async function rate(userId: string, daysAgo: number) {
    const uuid = `cp-rating-${userId}-${daysAgo}`;
    await db.insert(boardseshTicks).values({
      uuid,
      userId,
      boardType: BOARD,
      climbUuid: CLIMBS[0],
      angle: ANGLE,
      status: 'send',
      origin: 'native',
      attemptCount: 1,
      quality: 3,
      climbedAt: sql`(now() AT TIME ZONE 'UTC') - make_interval(days => ${daysAgo})`,
      createdAt: sql`(now() AT TIME ZONE 'UTC') - make_interval(days => ${daysAgo})`,
    });
  }

  it('takes the scarce bonus back from a rater pushed from position 10 to 12', async () => {
    const pushed = RATERS[9];
    // Raters 0-8 rate first; rater 9 is tenth, with 9 earlier raters: scarce.
    for (const [index, userId] of RATERS.slice(0, 10).entries()) {
      await rate(userId, 40 - index);
    }
    await settleAndRun();
    const scarce = async () =>
      (await ledgerRows()).some(
        (row) => row.userId === pushed && row.kind === 'help_rating_quality_scarce' && !row.revoked,
      );
    expect(await scarce()).toBe(true);

    // Two raters whose sends are older than everyone's arrive in the same page (an import, an alias merge).
    await rate(RATERS[10], 60);
    await rate(RATERS[11], 59);
    await settleAndRun();

    expect(await scarce()).toBe(false);
  });
});
