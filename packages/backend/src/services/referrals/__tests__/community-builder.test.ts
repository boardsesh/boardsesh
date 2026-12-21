/**
 * Community builder (#8409 PR 8, `referral-integration.md` 6.1-6.4 and 11.2)
 * on the real test Postgres: the achievement Codex's referral alerts already
 * know, now fed by the contributor ledger.
 *
 * - `communityBuilder` is the 2nd achievement and equals `COMMUNITY_BUILDER`.
 * - The worker alerts at 2 contributors (stage 50) and 3 (stage 100), only
 *   from 5 signups, each exactly once across two worker runs and a Codex
 *   `reconcile`. Muted preferences and a silent `recordProgress` advance the
 *   stage with no alert.
 * - With the flag off `contributors` is null and no contributors alert fires;
 *   a deal's counts never carry it.
 * - Delivery: a fresh 100 % alert revalidates inside the delivery transaction
 *   with the flag on and sends one push; with the flag off it is dropped.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { COMMUNITY_BUILDER, COMMUNITY_BUILDER_KIND, kindConfig } from '@boardsesh/contribution-points';
import {
  contributionPoints,
  notificationDeliveries,
  referralAccounts,
  referralAlerts,
  referralProgress,
  referrals,
} from '@boardsesh/db/schema';
import { referralAchievements, type ReferralCounts } from '@boardsesh/shared-schema/referrals';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { insertDevice } from '../../../__tests__/logbook-import-fixtures';
import { fakeBoss } from '../../../__tests__/year-recap-push-fixtures';
import * as queue from '../../job-queue';
import { deliverSprayNotification } from '../../spray-detection-notifications';
import { __resetContributionPointsFlagForTests } from '../../contribution-points/read-flag';
import { performReferralStep } from '../../contribution-points/__tests__/scripted/referral-actions';
import {
  EQ_CROWD,
  EQ_USERS,
  resetEquivalenceWorld,
  runWorker,
  useScriptClock,
} from '../../contribution-points/__tests__/harness';
import { recordProgress } from '../alerts';
import { getCounts } from '../dashboard';
import { enqueueReferralPush, referralPushTarget } from '../push';
import { reconcile } from '../rewards';

const [INVITER] = EQ_USERS;
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNUP = new Date('2026-03-02T09:00:00Z');
const TIMEOUT_MS = 120_000;
const flagOn = { contributorsEnabled: true };

/** Every Community builder stage the inviter's alerts carry, in order. */
async function builderAlerts(): Promise<number[]> {
  const rows = await db.select().from(referralAlerts).where(eq(referralAlerts.userId, INVITER));
  return rows.flatMap((row) => row.items.filter((item) => item.key === 'communityBuilder').map((item) => item.stage));
}

async function builderStage(): Promise<number | undefined> {
  const [row] = await db.select().from(referralProgress).where(eq(referralProgress.userId, INVITER));
  return row?.stages.communityBuilder;
}

async function setAlerts(on: boolean): Promise<void> {
  await db
    .insert(referralAccounts)
    .values({ userId: INVITER, reminders: on, celebrations: on })
    .onConflictDoUpdate({ target: referralAccounts.userId, set: { reminders: on, celebrations: on } });
}

/**
 * `signups` invitees, the first `activated` of them activated: the first two
 * signed up now, the rest a day later, so the worker credits two
 * contributors at +7 days and the third at +8.
 */
async function inviteCrowd(signups: number, activated: number): Promise<void> {
  for (const [index, inviteeId] of EQ_CROWD.slice(0, signups).entries()) {
    if (index === 2) {
      vi.setSystemTime(new Date(SIGNUP.getTime() + DAY_MS));
    }
    await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER });
    if (index < activated) {
      await performReferralStep({ kind: 'activate', inviteeId, activated: true });
    }
  }
}

/** Live activation rows written straight to the ledger, as the worker leaves them. */
async function creditContributors(inviteeIds: readonly string[]): Promise<void> {
  const config = kindConfig(COMMUNITY_BUILDER_KIND);
  await db.insert(contributionPoints).values(
    inviteeIds.map((inviteeId) => ({
      userId: INVITER,
      actorId: inviteeId,
      kind: COMMUNITY_BUILDER_KIND,
      category: config.category,
      sourceType: config.sourceType,
      sourceId: inviteeId,
      bucket: '2026-03',
      points: 10,
      configVersion: 1,
      earnedAt: new Date(SIGNUP.getTime() + 7 * DAY_MS),
    })),
  );
}

async function inviteDirectly(count: number): Promise<void> {
  await db
    .insert(referrals)
    .values(
      EQ_CROWD.slice(0, count).map((userId) => ({ userId, referrerId: INVITER, signedUpAt: SIGNUP, checkAfter: null })),
    );
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock(SIGNUP);
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points');
  __resetContributionPointsFlagForTests();
  await resetEquivalenceWorld();
  await setAlerts(true);
  await performReferralStep({ kind: 'initCutoff' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  __resetContributionPointsFlagForTests();
});

describe('the achievement', () => {
  it('is the 2nd entry and equals COMMUNITY_BUILDER', () => {
    expect(referralAchievements[1]).toEqual({
      key: COMMUNITY_BUILDER.key,
      target: 'contributors',
      threshold: COMMUNITY_BUILDER.threshold,
    });
    expect(referralAchievements.map((goal) => goal.threshold)).toEqual(
      referralAchievements.map((goal) => goal.threshold).sort((left, right) => left - right),
    );
  });
});

describe('Community builder alerts from the worker', () => {
  it(
    'alerts at 2 and at 3 contributors, each exactly once across worker runs and a reconcile',
    async () => {
      await inviteCrowd(5, 3);
      await runWorker(db, flagOn);
      expect(await builderAlerts()).toEqual([]);

      vi.setSystemTime(new Date(SIGNUP.getTime() + 7 * DAY_MS));
      await runWorker(db, flagOn);
      expect(await builderAlerts()).toEqual([50]);

      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      await runWorker(db, flagOn);
      await db.transaction((tx) => reconcile(tx, INVITER, null, { contributors: true }));
      expect(await builderAlerts()).toEqual([50, 100]);
      expect(await builderStage()).toBe(100);
    },
    TIMEOUT_MS,
  );

  it(
    'never moves the stage below 5 signups, though the ledger counts the contributors',
    async () => {
      await inviteCrowd(4, 3);
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      expect((await getCounts(db, INVITER, undefined, { contributors: true })).contributors).toBe(3);
      expect(await builderStage()).toBeUndefined();
      expect(await builderAlerts()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'advances the stage with no alert when the inviter muted both alerts',
    async () => {
      await setAlerts(false);
      await inviteCrowd(5, 3);
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      await runWorker(db, flagOn);
      expect(await builderStage()).toBe(100);
      expect(await builderAlerts()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it('a silent recordProgress advances the stage and queues no alert', async () => {
    const counts: ReferralCounts = { signup: 5, activation: 3, retention: 0, contributors: 3 };
    await db.transaction((tx) => recordProgress(tx, INVITER, counts, null, { silent: true }));
    expect(await builderStage()).toBe(100);
    expect(await db.select().from(referralAlerts).where(eq(referralAlerts.userId, INVITER))).toEqual([]);
  });
});

describe('with the flag off', () => {
  it(
    'leaves contributors null and fires no contributors alert, and a deal count never carries it',
    async () => {
      await inviteCrowd(5, 3);
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      // Shadow mode: the worker records silently. A Codex reconcile with the flag off alerts nothing for it.
      await runWorker(db);
      await db.delete(referralProgress);
      await db.transaction((tx) => reconcile(tx, INVITER, null, { contributors: false }));
      expect((await getCounts(db, INVITER)).contributors).toBeNull();
      expect(await builderStage()).toBeUndefined();
      expect(await builderAlerts()).toEqual([]);
      const dealCounts = await getCounts(db, INVITER, randomUUID(), { contributors: true });
      expect(dealCounts.contributors).toBeNull();
    },
    TIMEOUT_MS,
  );
});

describe('push delivery', () => {
  it('revalidates a fresh Community builder win with the flag on and sends it; drops it with the flag off', async () => {
    vi.useRealTimers();
    await insertDevice(INVITER, new Date(Date.now() + DAY_MS));
    await inviteDirectly(5);
    // Every other goal is already recorded, so the next reconcile adds only the Community builder win.
    await db.transaction((tx) => reconcile(tx, INVITER, null, { contributors: false }));
    await db.delete(referralAlerts);
    await creditContributors(EQ_CROWD.slice(0, 3));
    await db.transaction((tx) => reconcile(tx, INVITER, null, { contributors: true }));
    const [alert] = await db.select().from(referralAlerts).where(eq(referralAlerts.userId, INVITER));
    expect(alert.items.map((item) => [item.key, item.stage])).toEqual([['communityBuilder', 100]]);

    const offInside = await db.transaction((validation) =>
      referralPushTarget(alert.id, INVITER, 'en-US', validation, { contributors: false }),
    );
    expect(offInside).toBeNull();

    const { boss, send } = fakeBoss();
    vi.spyOn(queue, 'requireJobQueue').mockReturnValue(boss);
    await enqueueReferralPush(alert.id, INVITER);
    const [job] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, alert.id));
    expect(send).toHaveBeenCalledTimes(1);
    const fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: [{ status: 'ok', id: 'ticket' }] }) });
    vi.stubGlobal('fetch', fetch);
    await deliverSprayNotification(boss, job.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body).body).toBe(
      'You unlocked Community builder. Your invites are earning you points.',
    );
  });
});
