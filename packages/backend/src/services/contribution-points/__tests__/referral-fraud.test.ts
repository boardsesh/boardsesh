/**
 * Fraud controls on invite points (#8409 PR 8, `referral-integration.md`
 * 11.2 "referral-fraud"), on the real test Postgres:
 *
 * - the `no_self_referrals` check refuses a self-referral row;
 * - a pending-review invitee (`needs_review`) with `activated_at` earns, the
 *   default of owner decision 2;
 * - a month veto covers an invite added to that month after it, so the later
 *   invite never takes a freed top position, and an inviter-wide stop covers
 *   every month, now and later, until it is lifted;
 * - `claimReferral` refuses a mutual referral between two new accounts;
 * - excluding a deal invite takes its points and moves later invites up;
 *   restoring it gives them back.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { and, eq, isNull } from 'drizzle-orm';
import { contributionPoints, referrals } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { insertClimber } from '../../../__tests__/logbook-import-fixtures';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { claimReferral, claimUsername } from '../../referrals/accounts';
import { listInviteBlocks, setReferralCohortPoints, setReferralInviterPoints } from '../referral-veto';
import { performReferralStep } from './scripted/referral-actions';
import { EQ_ADMIN, EQ_CROWD, EQ_USERS, resetEquivalenceWorld, runWorker, useScriptClock } from './harness';

const [INVITER] = EQ_USERS;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SIGNUP = new Date('2026-03-02T09:00:00Z');
const TIMEOUT_MS = 180_000;
const flagOn = { contributorsEnabled: true };

async function liveInviteRows(inviterId: string) {
  return db
    .select({ sourceId: contributionPoints.sourceId, kind: contributionPoints.kind, points: contributionPoints.points })
    .from(contributionPoints)
    .where(and(eq(contributionPoints.userId, inviterId), isNull(contributionPoints.revokedAt)));
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock(SIGNUP);
  await resetEquivalenceWorld();
  await performReferralStep({ kind: 'initCutoff' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('invite points fraud controls', () => {
  it('refuses a self-referral row', async () => {
    const failure = await db
      .insert(referrals)
      .values({ userId: INVITER, referrerId: INVITER, signedUpAt: new Date() })
      .then(
        () => null,
        (error: unknown) => error,
      );
    // Drizzle wraps the driver error; the constraint is named on its cause.
    expect(String((failure as { cause?: unknown } | null)?.cause)).toMatch(/no_self_referrals/);
  });

  it(
    'credits a pending-review invitee on activated_at alone',
    async () => {
      const [invitee] = EQ_CROWD;
      await performReferralStep({ kind: 'invite', inviteeId: invitee, inviterId: INVITER });
      await performReferralStep({ kind: 'activate', inviteeId: invitee, activated: true });
      await db.update(referrals).set({ needsReview: true }).where(eq(referrals.userId, invitee));
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      expect(await liveInviteRows(INVITER)).toEqual([
        { sourceId: invitee, kind: 'community_referral_activation', points: 10 },
      ]);
    },
    TIMEOUT_MS,
  );

  // The month block covers invites that did not exist when the veto ran.
  it(
    'keeps a vetoed month vetoed for an invite added to it later',
    async () => {
      const early = EQ_CROWD.slice(0, 3);
      for (const inviteeId of early) {
        await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER });
        await performReferralStep({ kind: 'activate', inviteeId, activated: true });
      }
      await setReferralCohortPoints(EQ_ADMIN, {
        inviterId: INVITER,
        month: '2026-03',
        earnsPoints: false,
        reason: 'farm',
      });
      vi.setSystemTime(new Date(SIGNUP.getTime() + HOUR_MS));
      const late = EQ_CROWD[3];
      await performReferralStep({ kind: 'invite', inviteeId: late, inviterId: INVITER });
      await performReferralStep({ kind: 'activate', inviteeId: late, activated: true });
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      expect(await liveInviteRows(INVITER)).toEqual([]);
      expect(await listInviteBlocks(INVITER)).toEqual({ allInvites: false, months: ['2026-03'] });
    },
    TIMEOUT_MS,
  );

  it(
    'stops every invite of an inviter, in every month and later ones, until the stop is lifted',
    async () => {
      const [march, april] = EQ_CROWD;
      await performReferralStep({ kind: 'invite', inviteeId: march, inviterId: INVITER });
      await performReferralStep({ kind: 'activate', inviteeId: march, activated: true });
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      expect(await liveInviteRows(INVITER)).toHaveLength(1);

      const stop = { inviterId: INVITER, earnsPoints: false, reason: 'farm' };
      expect(await setReferralInviterPoints(EQ_ADMIN, stop)).toBe(true);
      expect(await setReferralInviterPoints(EQ_ADMIN, stop)).toBe(false);
      vi.setSystemTime(new Date('2026-04-02T09:00:00Z'));
      await performReferralStep({ kind: 'invite', inviteeId: april, inviterId: INVITER });
      await performReferralStep({ kind: 'activate', inviteeId: april, activated: true });
      vi.setSystemTime(new Date('2026-04-10T09:00:00Z'));
      await runWorker(db, flagOn);
      expect(await liveInviteRows(INVITER)).toEqual([]);

      expect(await setReferralInviterPoints(EQ_ADMIN, { ...stop, earnsPoints: true, reason: 'cleared' })).toBe(true);
      await runWorker(db, flagOn);
      const restored = Object.fromEntries((await liveInviteRows(INVITER)).map((row) => [row.sourceId, row.points]));
      expect(restored).toEqual({ [march]: 10, [april]: 10 });
    },
    TIMEOUT_MS,
  );

  it(
    'takes a deal invite out on exclusion, moves the next invite up, and gives it back on restore',
    async () => {
      const [dealInvite] = EQ_CROWD;
      await performReferralStep({ kind: 'invite', inviteeId: dealInvite, inviterId: INVITER, deal: true });
      await performReferralStep({ kind: 'activate', inviteeId: dealInvite, activated: true });
      for (const step of [1, 2, 3]) {
        const inviteeId = EQ_CROWD[step + 1];
        await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER });
        await performReferralStep({ kind: 'activate', inviteeId, activated: true });
      }
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      const pointsOf = async () =>
        Object.fromEntries((await liveInviteRows(INVITER)).map((row) => [row.sourceId, row.points]));
      expect(await pointsOf()).toMatchObject({ [dealInvite]: 10, [EQ_CROWD[4]]: 5 });

      await performReferralStep({ kind: 'dealExclusion', inviteeId: dealInvite, excluded: true });
      await runWorker(db, flagOn);
      const excluded = await pointsOf();
      expect(excluded[dealInvite]).toBeUndefined();
      expect(excluded[EQ_CROWD[4]]).toBe(10);

      await performReferralStep({ kind: 'dealExclusion', inviteeId: dealInvite, excluded: false });
      await runWorker(db, flagOn);
      expect(await pointsOf()).toMatchObject({ [dealInvite]: 10, [EQ_CROWD[4]]: 5 });
    },
    TIMEOUT_MS,
  );

  it('refuses a mutual referral between two new accounts', async () => {
    const created = new Date(SIGNUP.getTime() - HOUR_MS);
    const [first, second] = [randomUUID(), randomUUID()];
    await insertClimber(first, created);
    await insertClimber(second, created);
    const firstName = await claimUsername(first, `mutual${first.replace(/-/g, '').slice(0, 12)}`);
    const secondName = await claimUsername(second, `mutual${second.replace(/-/g, '').slice(0, 12)}`);
    expect(await claimReferral(second, firstName, SIGNUP)).toBe(true);
    expect(await claimReferral(first, secondName, SIGNUP)).toBe(false);
  });
});
