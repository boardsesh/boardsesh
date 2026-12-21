import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { getPostgresConstraintName } from '../utils/postgres-errors';

// ---------------------------------------------------------------------------
// The contribution points tables' own constraints (real Postgres, #8409).
//
// The worker is the only writer, so these checks are the last line against a
// planner bug: a row in a category the totals don't sum, a cap bucket the
// replan can't scope (the format is tied to the category), or a second live
// row for one source.
// ---------------------------------------------------------------------------

const describeWithDatabase = process.env.SKIP_TEST_INFRA === '1' ? describe.skip : describe;

const EARNER = 'contribution-schema-earner';
const FACT_TICK = 'contribution-schema-attempt';
const BLOCKER_TICK = 'contribution-schema-import';

function ledgerRow(overrides: Partial<typeof schema.contributionPoints.$inferInsert>) {
  return {
    userId: EARNER,
    kind: 'climb_first_send',
    category: 'climbing',
    sourceType: 'tick',
    sourceId: 'kilter:climb-a',
    bucket: '2026-W51',
    points: 5,
    configVersion: 1,
    earnedAt: new Date('2026-12-16T10:00:00Z'),
    ...overrides,
  };
}

async function violatedConstraint(write: Promise<unknown>): Promise<string | undefined> {
  try {
    await write;
  } catch (error) {
    return getPostgresConstraintName(error);
  }
  return undefined;
}

async function removeFixtures(): Promise<void> {
  await db.delete(schema.contributionTickFacts).where(eq(schema.contributionTickFacts.tickUuid, FACT_TICK));
  await db.delete(schema.contributionSendBlockers).where(eq(schema.contributionSendBlockers.tickUuid, BLOCKER_TICK));
  await db.delete(schema.users).where(eq(schema.users.id, EARNER));
}

describeWithDatabase('contribution points table constraints', () => {
  beforeAll(async () => {
    await removeFixtures();
    await db.insert(schema.users).values({ id: EARNER, email: `${EARNER}@example.test` });
  });

  afterAll(removeFixtures);

  it('accepts rows in week, month and none buckets', async () => {
    const inserted = await db
      .insert(schema.contributionPoints)
      .values([
        ledgerRow({ sourceId: 'kilter:climb-week', bucket: '2026-W01' }),
        ledgerRow({ sourceId: 'kilter:climb-last-week', bucket: '2026-W53' }),
        ledgerRow({ sourceId: 'kilter:climb-none', bucket: 'none' }),
        ledgerRow({
          kind: 'community_referral_activation',
          category: 'community',
          sourceType: 'referral',
          sourceId: 'invitee',
          bucket: '2026-12',
          points: 10,
        }),
      ])
      .returning({ id: schema.contributionPoints.id });
    expect(inserted).toHaveLength(4);
  });

  it('rejects an unknown category', async () => {
    const unknownCategory = db
      .insert(schema.contributionPoints)
      .values(ledgerRow({ sourceId: 'kilter:climb-karma', category: 'karma' }));
    expect(await violatedConstraint(unknownCategory)).toBe('contribution_points_category_check');
  });

  it.each([
    ['a day', 'climbing', '2026-12-16'],
    ['week 0', 'climbing', '2026-W00'],
    ['week 54', 'climbing', '2026-W54'],
    ['a month on a climbing row', 'climbing', '2026-12'],
    ['a week on a community row', 'community', '2026-W51'],
    ['none on a community row', 'community', 'none'],
    ['month 0', 'community', '2026-00'],
    ['month 13', 'community', '2026-13'],
  ])('rejects %s as a bucket', async (_label, category, bucket) => {
    const write = db
      .insert(schema.contributionPoints)
      .values(ledgerRow({ sourceId: `bucket:${category}:${bucket}`, category, bucket }));
    expect(await violatedConstraint(write)).toBe('contribution_points_bucket_check');
  });

  it('keeps one live row per earner, kind and source, and allows a new one after a revoke', async () => {
    const source = { sourceId: 'kilter:climb-live' };
    const [first] = await db
      .insert(schema.contributionPoints)
      .values(ledgerRow(source))
      .returning({ id: schema.contributionPoints.id });
    const secondLiveRow = db.insert(schema.contributionPoints).values(ledgerRow({ ...source, bucket: '2026-W52' }));
    expect(await violatedConstraint(secondLiveRow)).toBe('contribution_points_live_source_idx');

    await db
      .update(schema.contributionPoints)
      .set({ revokedAt: new Date('2026-12-17T10:00:00Z'), revokeReason: 'superseded' })
      .where(eq(schema.contributionPoints.id, first.id));
    const replacement = await db
      .insert(schema.contributionPoints)
      .values(ledgerRow({ ...source, bucket: '2026-W52' }))
      .returning({ id: schema.contributionPoints.id });
    expect(replacement).toHaveLength(1);
  });

  it('stores a native attempt with its tick id, canonical climb and an unmanaged opinion by default', async () => {
    await db.insert(schema.contributionTickFacts).values({
      tickUuid: FACT_TICK,
      tickId: 42,
      userId: EARNER,
      boardType: 'kilter',
      climbUuid: 'alias-climb',
      canonicalClimbUuid: 'canonical-climb',
      angle: 40,
      status: 'attempt',
      difficulty: 18,
      createdAt: new Date('2026-12-16T10:00:00Z'),
      climbedAt: new Date('2026-12-16T09:00:00Z'),
    });
    const [fact] = await db
      .select()
      .from(schema.contributionTickFacts)
      .where(eq(schema.contributionTickFacts.tickUuid, FACT_TICK));
    expect(fact).toMatchObject({
      status: 'attempt',
      tickId: 42,
      canonicalClimbUuid: 'canonical-climb',
      quality: null,
      difficulty: 18,
      opinionManaged: false,
    });
  });

  it('stores an imported send as a blocker on its canonical climb', async () => {
    await db.insert(schema.contributionSendBlockers).values({
      tickUuid: BLOCKER_TICK,
      tickId: 41,
      userId: EARNER,
      boardType: 'kilter',
      canonicalClimbUuid: 'canonical-climb',
      climbedAt: new Date('2026-11-30T09:00:00Z'),
    });
    const [blocker] = await db
      .select()
      .from(schema.contributionSendBlockers)
      .where(eq(schema.contributionSendBlockers.tickUuid, BLOCKER_TICK));
    expect(blocker).toMatchObject({ tickId: 41, canonicalClimbUuid: 'canonical-climb' });
    expect(blocker.climbedAt.toISOString()).toBe('2026-11-30T09:00:00.000Z');
  });

  it('starts every total, including climbing, at zero', async () => {
    const [totals] = await db.insert(schema.contributionTotals).values({ userId: EARNER }).returning();
    expect(totals).toMatchObject({ lifetimePoints: 0, climbingPoints: 0, helpPoints: 0, settingPoints: 0 });
  });
});
