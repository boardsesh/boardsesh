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
// replan can't scope, or a second live row for one source.
// ---------------------------------------------------------------------------

const describeWithDatabase = process.env.SKIP_TEST_INFRA === '1' ? describe.skip : describe;

const EARNER = 'contribution-schema-earner';
const FACT_TICK = 'contribution-schema-attempt';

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
  await db.delete(schema.users).where(eq(schema.users.id, EARNER));
}

describeWithDatabase('contribution points table constraints', () => {
  beforeAll(async () => {
    await removeFixtures();
    await db.insert(schema.users).values({ id: EARNER, email: `${EARNER}@example.test` });
  });

  afterAll(removeFixtures);

  it('accepts climbing rows in week, month and uncapped buckets', async () => {
    const inserted = await db
      .insert(schema.contributionPoints)
      .values([
        ledgerRow({}),
        ledgerRow({
          kind: 'community_referral_activation',
          category: 'community',
          sourceType: 'referral',
          sourceId: 'invitee',
          bucket: '2026-12',
          points: 10,
        }),
        ledgerRow({ kind: 'setting_award', category: 'setting', sourceId: 'award', bucket: 'none' }),
      ])
      .returning({ id: schema.contributionPoints.id });
    expect(inserted).toHaveLength(3);
  });

  it('rejects an unknown category and a malformed bucket', async () => {
    const unknownCategory = db
      .insert(schema.contributionPoints)
      .values(ledgerRow({ sourceId: 'kilter:climb-b', category: 'karma' }));
    expect(await violatedConstraint(unknownCategory)).toBe('contribution_points_category_check');
    const dayBucket = db
      .insert(schema.contributionPoints)
      .values(ledgerRow({ sourceId: 'kilter:climb-c', bucket: '2026-12-16' }));
    expect(await violatedConstraint(dayBucket)).toBe('contribution_points_bucket_check');
  });

  it('keeps one live row per earner, kind and source', async () => {
    const secondLiveRow = db.insert(schema.contributionPoints).values(ledgerRow({ bucket: '2026-W52' }));
    expect(await violatedConstraint(secondLiveRow)).toBe('contribution_points_live_source_idx');
  });

  it('stores a native attempt with its tick id and canonical climb', async () => {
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
    expect(fact).toMatchObject({ status: 'attempt', tickId: 42, canonicalClimbUuid: 'canonical-climb', quality: null });
  });

  it('starts every total, including climbing, at zero', async () => {
    const [totals] = await db.insert(schema.contributionTotals).values({ userId: EARNER }).returning();
    expect(totals).toMatchObject({ lifetimePoints: 0, climbingPoints: 0, helpPoints: 0, settingPoints: 0 });
  });
});
