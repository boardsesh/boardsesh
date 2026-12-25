/**
 * The database guards behind invite points (#8409 PR 8, referral-integration.md
 * 4.2 and 5.2), on the real test Postgres:
 *
 * - `contribution_points_referral_once_idx` allows one live row per invited
 *   climber and kind across every inviter, and leaves revoked rows and other
 *   kinds alone. Its predicate names exactly `CONTRIBUTION_KIND_FAMILIES.referral`,
 *   so a new referral kind fails here until a migration widens the index;
 * - a restore or insert the index would refuse is skipped, never thrown, so a
 *   reassigned inviter cannot roll back a worker page (5.3);
 * - `contribution_override_events` accepts only the two audit actions;
 * - through the worker: a manual `referrer_id` move replans both inviters in
 *   one page, a back-and-forth move with only one cohort key enqueued still
 *   converges on one live row, and a replayed page or a double nudge writes
 *   nothing (5.3).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { contributionOverrideEvents, contributionPoints, contributionTotals, referrals } from '@boardsesh/db/schema';
import {
  CONTRIBUTION_KIND_FAMILIES,
  referralCohortGroupKey,
  referralGroupKey,
  type DesiredRow,
  type ReferralKind,
} from '@boardsesh/contribution-points';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { applyLedgerPlan } from '../apply';
import { enqueueContributionReplan } from '../enqueue';
import { runContributionPage } from '../tail';
import { resetLedger, seedAccountsAndClimbs, SENDER, SETTERS } from './fixtures';
import {
  EQ_CROWD,
  EQ_USERS,
  expectLedgerMatchesPlanners,
  resetEquivalenceWorld,
  runWorker,
  useScriptClock,
} from './harness';
import { performReferralStep } from './scripted/referral-actions';

const [INVITER_A, INVITER_B] = SETTERS;
const INVITEE = SENDER;

const REFERRAL_ONCE_INDEX = 'contribution_points_referral_once_idx';

function inviteRow(
  userId: string,
  kind: ReferralKind,
  revoked = false,
): DesiredRow & typeof contributionPoints.$inferInsert {
  return {
    userId,
    actorId: INVITEE,
    kind,
    category: 'community',
    sourceType: 'referral',
    sourceId: INVITEE,
    bucket: '2026-11',
    points: 10,
    configVersion: 1,
    earnedAt: new Date('2026-11-08T00:00:00Z'),
    revokedAt: revoked ? new Date('2026-11-20T00:00:00Z') : null,
    revokeReason: revoked ? 'invite_removed' : null,
    boardType: null,
    layoutId: null,
    boardId: null,
    gymId: null,
    climbUuid: null,
    tickUuid: null,
  };
}

/** Inviter A holds the live row; inviter B a revoked exact match. Returns B's id. */
async function seedMovedInvite(kind: ReferralKind): Promise<number> {
  const [, inviterB] = await db
    .insert(contributionPoints)
    .values([inviteRow(INVITER_A, kind), inviteRow(INVITER_B, kind, true)])
    .returning({ id: contributionPoints.id });
  return inviterB.id;
}

const emptyPlan = { insert: [], revoke: [], supersede: [], restore: [] };

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
});

describe('one live invite row per invited climber and kind', () => {
  it.each(CONTRIBUTION_KIND_FAMILIES.referral)(
    'refuses a second live %s row for the same invitee under another inviter',
    async (kind) => {
      await db.insert(contributionPoints).values(inviteRow(INVITER_A, kind));
      await expect(db.insert(contributionPoints).values(inviteRow(INVITER_B, kind))).rejects.toMatchObject({
        cause: { code: '23505', constraint_name: REFERRAL_ONCE_INDEX },
      });
    },
  );

  it('names exactly the referral family in its predicate', async () => {
    const result = await db.execute(
      sql`SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = ${REFERRAL_ONCE_INDEX}`,
    );
    const [definition] = Array.from(result as Iterable<{ indexdef: string }>);
    expect(definition?.indexdef).toMatch(/^CREATE UNIQUE INDEX .* \(kind, source_id\) WHERE /);
    const predicate = definition.indexdef.slice(definition.indexdef.indexOf(' WHERE '));
    const kinds = [...predicate.matchAll(/'([a-z_]+)'::text/g)].map((match) => match[1]).sort();
    expect(kinds).toEqual([...CONTRIBUTION_KIND_FAMILIES.referral].sort());
  });

  it('allows a live row beside revoked ones, and one row of each kind', async () => {
    await db
      .insert(contributionPoints)
      .values([
        inviteRow(INVITER_A, 'community_referral_activation', true),
        inviteRow(INVITER_B, 'community_referral_activation'),
        inviteRow(INVITER_B, 'community_referral_retention'),
      ]);
    expect(await db.select().from(contributionPoints)).toHaveLength(3);
  });

  it('leaves other kinds with a shared source to the per-earner index', async () => {
    const help = { category: 'help', kind: 'help_rating_quality', sourceType: 'climb', bucket: '2026-W45' } as const;
    await db.insert(contributionPoints).values([
      { ...inviteRow(INVITER_A, 'community_referral_activation'), ...help },
      { ...inviteRow(INVITER_B, 'community_referral_activation'), ...help },
    ]);
    expect(await db.select().from(contributionPoints)).toHaveLength(2);
  });
});

describe('a moved invite never makes a worker page throw', () => {
  it('pins the hazard: a plain restore beside a live row breaks the index', async () => {
    const inviterBRow = await seedMovedInvite('community_referral_activation');
    await expect(
      db
        .update(contributionPoints)
        .set({ revokedAt: null, revokeReason: null })
        .where(eq(contributionPoints.id, inviterBRow)),
    ).rejects.toMatchObject({ cause: { code: '23505', constraint_name: REFERRAL_ONCE_INDEX } });
  });

  it.each(CONTRIBUTION_KIND_FAMILIES.referral)('skips a %s restore while another inviter is live', async (kind) => {
    const inviterBRow = await seedMovedInvite(kind);
    const counts = await db.transaction((transaction) =>
      applyLedgerPlan(transaction, { ...emptyPlan, restore: [inviterBRow] }),
    );
    expect(counts.restored).toBe(0);
    const live = await db
      .select({ userId: contributionPoints.userId })
      .from(contributionPoints)
      .where(isNull(contributionPoints.revokedAt));
    expect(live).toEqual([{ userId: INVITER_A }]);
    expect(await db.select().from(contributionTotals)).toEqual([]);
  });

  it('still restores an invite row once no other inviter holds it', async () => {
    const [inviterBRow] = await db
      .insert(contributionPoints)
      .values([inviteRow(INVITER_B, 'community_referral_activation', true)])
      .returning({ id: contributionPoints.id });
    const counts = await db.transaction((transaction) =>
      applyLedgerPlan(transaction, { ...emptyPlan, restore: [inviterBRow.id] }),
    );
    expect(counts.restored).toBe(1);
  });

  it('skips an insert the index refuses instead of throwing', async () => {
    await db.insert(contributionPoints).values(inviteRow(INVITER_A, 'community_referral_retention'));
    const counts = await db.transaction((transaction) =>
      applyLedgerPlan(transaction, { ...emptyPlan, insert: [inviteRow(INVITER_B, 'community_referral_retention')] }),
    );
    expect(counts.inserted).toBe(0);
    expect(await db.select().from(contributionPoints)).toHaveLength(1);
  });
});

describe('the override audit', () => {
  it('records vetoes and restores and refuses any other action', async () => {
    const event = {
      userId: INVITER_A,
      kind: 'community_referral_activation',
      sourceId: INVITEE,
      reason: 'Farmed invites',
      adminId: 'cp-admin',
    };
    await db.insert(contributionOverrideEvents).values([
      { ...event, action: 'vetoed' },
      { ...event, action: 'restored' },
    ]);
    await expect(
      db.insert(contributionOverrideEvents).values({ ...event, action: 'deleted' as 'vetoed' }),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint_name: 'contribution_override_events_action_check' } });
    expect(await db.select().from(contributionOverrideEvents)).toHaveLength(2);
  });
});

describe('a reassigned inviter through the worker', () => {
  const [FROM, TO] = EQ_USERS;
  const [MOVED] = EQ_CROWD;
  const ACTIVATION: ReferralKind = 'community_referral_activation';
  const MONTH = '2026-03';

  async function liveHolders(): Promise<string[]> {
    const rows = await db
      .select({ userId: contributionPoints.userId })
      .from(contributionPoints)
      .where(and(eq(contributionPoints.sourceId, MOVED), isNull(contributionPoints.revokedAt)));
    return rows.map((row) => row.userId);
  }

  /** The manual SQL an operator might run: no hook, so nothing is enqueued. */
  async function moveTo(inviterId: string): Promise<void> {
    await db.update(referrals).set({ referrerId: inviterId }).where(eq(referrals.userId, MOVED));
  }

  async function enqueue(keys: string[]): Promise<void> {
    await db.transaction((tx) => enqueueContributionReplan(tx, keys, 'test'));
  }

  beforeEach(async () => {
    useScriptClock();
    await resetEquivalenceWorld();
    await performReferralStep({ kind: 'initCutoff' });
    await performReferralStep({ kind: 'invite', inviteeId: MOVED, inviterId: FROM });
    await performReferralStep({ kind: 'activate', inviteeId: MOVED, activated: true });
    vi.setSystemTime(new Date(Date.now() + 8 * 24 * 60 * 60 * 1000));
    await runWorker();
    expect(await liveHolders()).toEqual([FROM]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves the rows in one page after a manual move and its referral key', async () => {
    await moveTo(TO);
    await enqueue([referralGroupKey(MOVED)]);
    const page = await runContributionPage(db);
    expect(page).toMatchObject({ inserted: 1, revoked: 1 });
    expect(await liveHolders()).toEqual([TO]);
    const [revoked] = await db
      .select()
      .from(contributionPoints)
      .where(and(eq(contributionPoints.userId, FROM), eq(contributionPoints.kind, ACTIVATION)));
    expect(revoked?.revokeReason).toBe('invite_removed');
    await expectLedgerMatchesPlanners();
  });

  it('converges on one live row after A -> B -> A -> B with only the new cohort key enqueued', async () => {
    await moveTo(TO);
    await enqueue([referralGroupKey(MOVED)]);
    await runWorker();
    await moveTo(FROM);
    await enqueue([referralGroupKey(MOVED)]);
    await runWorker();
    expect(await liveHolders()).toEqual([FROM]);
    // B holds a revoked exact match; only B's cohort is enqueued, so the closure must bring in A's.
    await moveTo(TO);
    await enqueue([referralCohortGroupKey(TO, MONTH)]);
    const page = await runContributionPage(db);
    expect(page).toMatchObject({ restored: 1, revoked: 1 });
    expect(await liveHolders()).toEqual([TO]);
    await expectLedgerMatchesPlanners();
  });

  it('writes nothing on a replayed page or a double nudge', async () => {
    const keys = [referralGroupKey(MOVED), referralCohortGroupKey(FROM, MONTH)];
    for (let replay = 0; replay < 2; replay++) {
      await enqueue(keys);
      await enqueue(keys);
      const page = await runContributionPage(db);
      expect(page).toMatchObject({ inserted: 0, revoked: 0, superseded: 0, restored: 0 });
    }
    expect(await liveHolders()).toEqual([FROM]);
    await expectLedgerMatchesPlanners();
  });
});
