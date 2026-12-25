/**
 * The admin invite veto (#8409 PR 8, `referral-integration.md` 10 and 11.2
 * "Admin resolver test"), through the GraphQL resolvers on the real test
 * Postgres:
 *
 * - only global admins reach any of the four operations;
 * - a deal invite's points veto is accepted, takes its points and frees its
 *   position, and leaves every cash and `referrals` row as it was;
 * - toggling twice writes one veto and one restore event per kind, returned
 *   newest first, and a repeated toggle writes nothing;
 * - a cohort veto changes every invite of that month and no other.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { and, asc, eq, isNull } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  communityRoles,
  contributionOverrideEvents,
  contributionOverrides,
  contributionPoints,
  referralBonuses,
  referralDeals,
  referralReviews,
  referrals,
} from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { referralMutations, referralQueries } from '../../../graphql/resolvers/referrals';
import { createDeal } from '../../referrals/admin';
import { performReferralStep } from './scripted/referral-actions';
import { EQ_ADMIN, EQ_CROWD, EQ_USERS, resetEquivalenceWorld, runWorker, useScriptClock } from './harness';

const [INVITER, BOARD_ADMIN, CLIMBER] = EQ_USERS;
const MARCH = EQ_CROWD.slice(0, 4);
const APRIL = EQ_CROWD.slice(4, 6);
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNUP = new Date('2026-03-02T09:00:00Z');
const APRIL_SIGNUP = new Date('2026-04-02T09:00:00Z');
const TIMEOUT_MS = 180_000;
const flagOn = { contributorsEnabled: true };

const ctx = (userId?: string) =>
  ({ connectionId: randomUUID(), isAuthenticated: Boolean(userId), userId }) as ConnectionContext;
const asAdmin = () => ctx(EQ_ADMIN);

async function cashSnapshot() {
  return {
    deals: await db.select().from(referralDeals).orderBy(asc(referralDeals.id)),
    bonuses: await db.select().from(referralBonuses).orderBy(asc(referralBonuses.id)),
    reviews: await db.select().from(referralReviews).orderBy(asc(referralReviews.id)),
    referrals: await db.select().from(referrals).orderBy(asc(referrals.userId)),
  };
}

async function liveRows() {
  return db
    .select({ sourceId: contributionPoints.sourceId, points: contributionPoints.points })
    .from(contributionPoints)
    .where(and(eq(contributionPoints.userId, INVITER), isNull(contributionPoints.revokedAt)));
}

async function invitesBySource() {
  const invites = await referralQueries.adminReferralInvites(null, { inviterId: INVITER }, asAdmin());
  return new Map(invites.map((invite) => [invite.referredUserId, invite]));
}

/** Four March invitees under a creator deal, all activated and credited a week on. */
async function seedMarchDeal(): Promise<void> {
  await createDeal(EQ_ADMIN, {
    userId: INVITER,
    instagram: 'eqveto',
    startsAt: SIGNUP.toISOString().slice(0, 10),
    currency: 'USD',
    budgetCents: 3000,
    rules: [{ target: 'activation', threshold: 1, repeats: 3, amountCents: 1000 }],
  });
  for (const inviteeId of MARCH) {
    await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER, deal: true });
    await performReferralStep({ kind: 'activate', inviteeId, activated: true });
  }
  vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
  await runWorker(db, flagOn);
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock(SIGNUP);
  await resetEquivalenceWorld();
  await db.insert(communityRoles).values([
    { userId: EQ_ADMIN, role: 'admin', boardType: null },
    { userId: BOARD_ADMIN, role: 'admin', boardType: 'kilter' },
  ]);
  await performReferralStep({ kind: 'initCutoff' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('who may veto invite points', () => {
  it('refuses signed-out callers, climbers and board-scoped admins on every operation', async () => {
    await performReferralStep({ kind: 'invite', inviteeId: MARCH[0], inviterId: INVITER });
    const veto = { referredUserId: MARCH[0], earnsPoints: false, reason: 'farm' };
    const cohort = { inviterId: INVITER, month: '2026-03', earnsPoints: false, reason: 'farm' };
    for (const [caller, error] of [
      [undefined, 'Authentication'],
      [CLIMBER, 'Admin role'],
      [BOARD_ADMIN, 'Admin role'],
    ] as const) {
      const context = () => ctx(caller);
      await expect(referralQueries.adminReferralInvites(null, { inviterId: INVITER }, context())).rejects.toThrow(
        error,
      );
      await expect(
        referralQueries.adminReferralInviteEvents(null, { referredUserId: MARCH[0] }, context()),
      ).rejects.toThrow(error);
      await expect(referralMutations.setReferralInvitePoints(null, veto, context())).rejects.toThrow(error);
      await expect(referralMutations.setReferralCohortPoints(null, cohort, context())).rejects.toThrow(error);
    }
    expect(await db.select().from(contributionOverrides)).toEqual([]);
    expect(await db.select().from(contributionOverrideEvents)).toEqual([]);
  });

  it('rejects an unknown invite, a blank reason and a malformed month', async () => {
    await expect(
      referralMutations.setReferralInvitePoints(
        null,
        { referredUserId: 'nobody', earnsPoints: false, reason: 'farm' },
        asAdmin(),
      ),
    ).rejects.toThrow('Unknown invite');
    await performReferralStep({ kind: 'invite', inviteeId: MARCH[0], inviterId: INVITER });
    await expect(
      referralMutations.setReferralInvitePoints(
        null,
        { referredUserId: MARCH[0], earnsPoints: false, reason: ' ' },
        asAdmin(),
      ),
    ).rejects.toThrow();
    await expect(
      referralMutations.setReferralCohortPoints(
        null,
        { inviterId: INVITER, month: '2026-13', earnsPoints: false, reason: 'farm' },
        asAdmin(),
      ),
    ).rejects.toThrow();
    expect(await db.select().from(contributionOverrides)).toEqual([]);
  });
});

describe('vetoing one invite', () => {
  it(
    'takes a deal invite’s points, frees its position and leaves cash alone; a restore gives them back',
    async () => {
      await seedMarchDeal();
      const [first, , , fourth] = MARCH;
      expect((await invitesBySource()).get(fourth)).toMatchObject({ dealAttributed: true, livePoints: 5 });
      const cash = await cashSnapshot();

      const veto = { referredUserId: first, earnsPoints: false, reason: 'same device as the inviter' };
      expect(await referralMutations.setReferralInvitePoints(null, veto, asAdmin())).toBe(true);
      await runWorker(db, flagOn);
      const vetoed = await invitesBySource();
      expect(vetoed.get(first)).toMatchObject({ vetoed: true, livePoints: 0, excluded: false, activated: true });
      // The fourth invitee moves up to position 3 and earns the full tier.
      expect(vetoed.get(fourth)).toMatchObject({ vetoed: false, livePoints: 10 });
      expect(await cashSnapshot()).toEqual(cash);

      // A repeated veto changes nothing and writes no audit row.
      expect(await referralMutations.setReferralInvitePoints(null, veto, asAdmin())).toBe(false);

      const restore = { referredUserId: first, earnsPoints: true, reason: 'checked: a real climber' };
      expect(await referralMutations.setReferralInvitePoints(null, restore, asAdmin())).toBe(true);
      expect(await referralMutations.setReferralInvitePoints(null, restore, asAdmin())).toBe(false);
      await runWorker(db, flagOn);
      const restored = await invitesBySource();
      expect(restored.get(first)).toMatchObject({ vetoed: false, livePoints: 10 });
      expect(restored.get(fourth)).toMatchObject({ livePoints: 5 });
      expect(await cashSnapshot()).toEqual(cash);

      const events = await referralQueries.adminReferralInviteEvents(null, { referredUserId: first }, asAdmin());
      expect(events.map((event) => [event.action, event.reason, event.adminId])).toEqual([
        ['restored', restore.reason, EQ_ADMIN],
        ['restored', restore.reason, EQ_ADMIN],
        ['vetoed', veto.reason, EQ_ADMIN],
        ['vetoed', veto.reason, EQ_ADMIN],
      ]);
      expect(new Set(events.slice(0, 2).map((event) => event.kind))).toEqual(
        new Set(['community_referral_activation', 'community_referral_retention']),
      );
      expect(await referralQueries.adminReferralInviteEvents(null, { referredUserId: fourth }, asAdmin())).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'holds a pre-veto so the first credit pass never writes the invite',
    async () => {
      const [farmed, real] = MARCH;
      for (const inviteeId of [farmed, real]) {
        await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER });
        await performReferralStep({ kind: 'activate', inviteeId, activated: true });
      }
      const veto = { referredUserId: farmed, earnsPoints: false, reason: 'farm' };
      expect(await referralMutations.setReferralInvitePoints(null, veto, asAdmin())).toBe(true);
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      expect((await liveRows()).map((row) => [row.sourceId, row.points])).toEqual([[real, 10]]);
    },
    TIMEOUT_MS,
  );
});

describe('vetoing a cohort month', () => {
  it(
    'changes every invite of that month and no other, and restores them together',
    async () => {
      for (const inviteeId of MARCH) {
        await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER });
      }
      vi.setSystemTime(APRIL_SIGNUP);
      for (const inviteeId of APRIL) {
        await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER });
      }
      // Another inviter's March invite is never part of this cohort.
      await performReferralStep({ kind: 'invite', inviteeId: EQ_CROWD[6], inviterId: CLIMBER });

      const cohort = { inviterId: INVITER, month: '2026-03', earnsPoints: false, reason: 'one farm, one month' };
      const cash = await cashSnapshot();
      expect(await referralMutations.setReferralCohortPoints(null, cohort, asAdmin())).toBe(MARCH.length);
      expect(await referralMutations.setReferralCohortPoints(null, cohort, asAdmin())).toBe(0);
      const invites = await invitesBySource();
      expect(MARCH.map((inviteeId) => invites.get(inviteeId)?.vetoed)).toEqual(MARCH.map(() => true));
      expect(APRIL.map((inviteeId) => invites.get(inviteeId)?.vetoed)).toEqual([false, false]);
      expect([...invites.values()].map((invite) => invite.cohortMonth)).toEqual([
        ...MARCH.map(() => '2026-03'),
        ...APRIL.map(() => '2026-04'),
      ]);
      const vetoedSources = await db
        .selectDistinct({ sourceId: contributionOverrides.sourceId })
        .from(contributionOverrides);
      // One veto per invite and kind, plus the lasting block on the month for invites added later.
      expect(vetoedSources.map((row) => row.sourceId).sort()).toEqual(['cohort:2026-03', ...MARCH].sort());
      expect(await db.select().from(contributionOverrideEvents)).toHaveLength(MARCH.length * 2 + 1);

      const restore = { ...cohort, earnsPoints: true, reason: 'cleared' };
      expect(await referralMutations.setReferralCohortPoints(null, restore, asAdmin())).toBe(MARCH.length);
      expect(await db.select().from(contributionOverrides)).toEqual([]);
      expect(await cashSnapshot()).toEqual(cash);
    },
    TIMEOUT_MS,
  );
});
