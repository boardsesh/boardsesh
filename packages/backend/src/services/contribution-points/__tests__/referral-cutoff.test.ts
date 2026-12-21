/**
 * The hourly referral cutoff step (#8409 PR 8, `referral-integration.md` 4 and
 * 8.2), on the real test Postgres through the worker:
 *
 * - an activation is written in the hour its `earned_at` (signup + 7 days)
 *   is at or before the cutoff, a retention at signup + 28 days, not earlier;
 * - the step does nothing while the cutoff is NULL, in the hour it already
 *   reached, or when the state row is missing;
 * - an advance whose interval holds 04:00 UTC enqueues every cohort (the
 *   daily backstop), including a worker idle for the whole 04:00 hour or a day;
 * - during a rebuild the keys wait in the outbox and are cleared after it;
 * - a session TimeZone with a DST change does not move the window by an hour.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { eq, like, sql } from 'drizzle-orm';
import { contributionDirty, contributionState } from '@boardsesh/db/schema';
import { referralCohortGroupKey } from '@boardsesh/contribution-points';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { startContributionRebuild } from '../rebuild';
import {
  advanceReferralCutoff,
  containsBackstopBoundary,
  databaseNow,
  initReferralCutoff,
  readReferralCutoff,
  referralCutoffHour,
} from '../referral-cutoff';
import { runContributionPage } from '../tail';
import { performReferralStep } from './scripted/referral-actions';
import {
  EQ_CROWD,
  EQ_USERS,
  expectLedgerMatchesPlanners,
  resetEquivalenceWorld,
  runWorker,
  snapshotLedger,
  useScriptClock,
  withSessionTimeZone,
} from './harness';

const [INVITER, SECOND_INVITER] = EQ_USERS;
const [INVITEE, SECOND_INVITEE] = EQ_CROWD;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SIGNUP = new Date('2026-03-02T09:00:00Z');
const TIMEOUT_MS = 120_000;

const at = (iso: string) => new Date(iso);

async function inviteKinds(): Promise<string[]> {
  return (await snapshotLedger()).live
    .filter((row) => row.userId === INVITER)
    .map((row) => String(row.kind))
    .sort();
}

async function referralKeys(): Promise<string[]> {
  const rows = await db.select().from(contributionDirty).where(like(contributionDirty.groupKey, 'referral%'));
  return rows.map((row) => row.groupKey).sort();
}

/** Move the clock and run the worker, which starts with the hourly step. */
async function workerAt(now: Date, database = db) {
  vi.setSystemTime(now);
  return runWorker(database);
}

/** One activated and retained invitee of `INVITER`, signed up at `SIGNUP`, with the cutoff set then. */
async function seedInvite(signedUpAt: Date = SIGNUP): Promise<void> {
  vi.setSystemTime(signedUpAt);
  await performReferralStep({ kind: 'initCutoff' });
  await performReferralStep({ kind: 'invite', inviteeId: INVITEE, inviterId: INVITER });
  await performReferralStep({ kind: 'activate', inviteeId: INVITEE, activated: true });
  await performReferralStep({ kind: 'retain', inviteeId: INVITEE, retained: true });
  await runWorker();
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock(SIGNUP);
  await resetEquivalenceWorld();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('containsBackstopBoundary', () => {
  it('holds 04:00 UTC in (from, to], whatever the gap', () => {
    expect(containsBackstopBoundary(at('2026-03-02T03:00Z'), at('2026-03-02T04:00Z'))).toBe(true);
    expect(containsBackstopBoundary(at('2026-03-02T04:00Z'), at('2026-03-02T05:00Z'))).toBe(false);
    // A worker idle from 03:40 to 05:10: its cutoffs are 03:00 and 05:00.
    expect(containsBackstopBoundary(at('2026-03-02T03:00Z'), at('2026-03-02T05:00Z'))).toBe(true);
    expect(containsBackstopBoundary(at('2026-03-02T05:00Z'), at('2026-03-03T03:00Z'))).toBe(false);
    expect(containsBackstopBoundary(at('2026-03-02T05:00Z'), at('2026-03-03T05:00Z'))).toBe(true);
    expect(containsBackstopBoundary(at('2026-03-02T05:00Z'), at('2026-03-05T02:00Z'))).toBe(true);
  });

  it('truncates every cutoff to the UTC hour', () => {
    expect(referralCutoffHour(at('2026-03-02T09:59:59.999Z'))).toEqual(at('2026-03-02T09:00Z'));
  });
});

describe('the hourly referral cutoff step', () => {
  it(
    'writes the activation at signup + 7 days and the retention at + 28 days, not an hour early',
    async () => {
      await seedInvite();
      expect(await inviteKinds()).toEqual([]);
      await workerAt(new Date(SIGNUP.getTime() + 7 * DAY_MS - 1));
      expect(await inviteKinds()).toEqual([]);
      const crossing = await workerAt(new Date(SIGNUP.getTime() + 7 * DAY_MS));
      expect(crossing.referralCutoff).toMatchObject({ cohorts: 1, backstop: false });
      expect(await inviteKinds()).toEqual(['community_referral_activation']);

      await workerAt(new Date(SIGNUP.getTime() + 28 * DAY_MS - 1));
      expect(await inviteKinds()).toEqual(['community_referral_activation']);
      await workerAt(new Date(SIGNUP.getTime() + 28 * DAY_MS));
      expect(await inviteKinds()).toEqual(['community_referral_activation', 'community_referral_retention']);
      expect(await referralKeys()).toEqual([]);
      await expectLedgerMatchesPlanners();
    },
    TIMEOUT_MS,
  );

  it(
    'does nothing in the hour it reached, while NULL, or without a state row',
    async () => {
      await seedInvite();
      vi.setSystemTime(new Date(SIGNUP.getTime() + 30 * 60 * 1000));
      expect(await advanceReferralCutoff(db)).toBeNull();

      await db.update(contributionState).set({ referralCutoff: null });
      vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
      expect(await advanceReferralCutoff(db)).toBeNull();
      expect(await readReferralCutoff(db)).toBeNull();
      expect(await referralKeys()).toEqual([]);

      await db.delete(contributionState);
      expect(await advanceReferralCutoff(db)).toBeNull();
      await expect(initReferralCutoff(db)).rejects.toThrow(/no state row/);
      expect(await referralKeys()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'enqueues only crossed cohorts in an ordinary hour, and every cohort across 04:00 UTC',
    async () => {
      vi.setSystemTime(at('2026-03-02T02:00Z'));
      await performReferralStep({ kind: 'initCutoff' });
      await performReferralStep({ kind: 'invite', inviteeId: SECOND_INVITEE, inviterId: SECOND_INVITER });
      await runWorker();
      const cohort = referralCohortGroupKey(SECOND_INVITER, '2026-03');

      vi.setSystemTime(at('2026-03-02T03:40Z'));
      expect(await advanceReferralCutoff(db)).toMatchObject({ cohorts: 0, backstop: false });
      // Idle through the whole 04:00 hour: 03:00 to 05:00 still runs the backstop.
      vi.setSystemTime(at('2026-03-02T05:10Z'));
      expect(await advanceReferralCutoff(db)).toMatchObject({
        to: at('2026-03-02T05:00Z'),
        cohorts: 1,
        backstop: true,
      });
      expect(await referralKeys()).toEqual([cohort]);
      await runWorker();
      expect(await referralKeys()).toEqual([]);

      vi.setSystemTime(at('2026-03-02T06:00Z'));
      expect(await advanceReferralCutoff(db)).toMatchObject({ cohorts: 0, backstop: false });
      // A worker down for more than a day always crosses 04:00.
      vi.setSystemTime(at('2026-03-03T07:00Z'));
      expect(await advanceReferralCutoff(db)).toMatchObject({ cohorts: 1, backstop: true });
      const [dirty] = await db.select().from(contributionDirty).where(eq(contributionDirty.groupKey, cohort));
      expect(dirty?.reason).toBe('referral_backstop');
    },
    TIMEOUT_MS,
  );

  it(
    'replans invite keys during a facts backfill, since invites never read tick facts',
    async () => {
      await seedInvite();
      await startContributionRebuild(db);
      vi.setSystemTime(new Date(SIGNUP.getTime() + 7 * DAY_MS + HOUR_MS));
      await advanceReferralCutoff(db);
      const cohort = referralCohortGroupKey(INVITER, '2026-03');
      expect(await referralKeys()).toEqual([cohort]);
      // A tail page while the rebuild backfills facts reads account and invite keys, nothing else.
      await runContributionPage(db);
      expect(await referralKeys()).toEqual([]);
      expect(await inviteKinds()).toEqual(['community_referral_activation']);

      await runWorker();
      expect(await referralKeys()).toEqual([]);
      expect(await inviteKinds()).toEqual(['community_referral_activation']);
      await expectLedgerMatchesPlanners();
    },
    TIMEOUT_MS,
  );

  it(
    'counts fixed hours in a session TimeZone that changes for DST',
    async () => {
      // Sydney leaves DST on 2026-04-05: 7 local days from 31 March are 169 hours, the window is 168.
      const sydney = withSessionTimeZone('Australia/Sydney');
      const signup = at('2026-03-31T10:00Z');
      await seedInvite(signup);
      await workerAt(new Date(signup.getTime() + 7 * DAY_MS - 1), sydney);
      expect(await inviteKinds()).toEqual([]);
      const crossing = await workerAt(new Date(signup.getTime() + 7 * DAY_MS), sydney);
      expect(crossing.referralCutoff).toMatchObject({ cohorts: 1 });
      const [row] = (await snapshotLedger()).live.filter((candidate) => candidate.userId === INVITER);
      expect(row?.earnedAt).toBe(at('2026-04-07T10:00Z').toISOString());
      expect(await referralKeys()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'sets an operator’s first cutoff from the database clock, not the machine’s',
    async () => {
      // The script clock (2026-03-02) stands in for a skewed operator laptop.
      await db.update(contributionState).set({ referralCutoff: null });
      const { cutoff } = await initReferralCutoff(db, await databaseNow(db));
      const [database] = await db.execute<{ hour: Date | string }>(
        sql`SELECT to_timestamp(floor(extract(epoch FROM now()) / 3600) * 3600) AS hour`,
      );
      expect(cutoff).toEqual(new Date(database?.hour ?? 0));
      expect(cutoff).not.toEqual(referralCutoffHour(new Date()));
    },
    TIMEOUT_MS,
  );
});
