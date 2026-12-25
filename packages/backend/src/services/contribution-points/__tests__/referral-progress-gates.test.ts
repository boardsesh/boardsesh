/**
 * When the worker holds back referral progress (#8409 PR 8), on the real
 * test Postgres:
 *
 * - an inviter known not to be shown points (a non-tester during QA) is not
 *   recorded on a loud page: no alert that delivery would drop, and the
 *   stage stays unadvanced for when they are shown;
 * - while a rebuild backfills facts (`holdsLedgerWrites`), the tail still
 *   replans referral keys, so an admin veto or restore lands at once;
 * - while a rebuild runs, that replan records progress silently.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const hidden = vi.hoisted(() => new Set<string>());
vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../read-flag', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../read-flag')>()),
  isContributionPointsHiddenNow: (userId: string) => hidden.has(userId),
}));

import { and, eq, isNull } from 'drizzle-orm';
import { contributionPoints, referralAccounts, referralAlerts, referralProgress } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { readContributionRebuild, startContributionRebuild } from '../rebuild';
import { runContributionPage } from '../tail';
import { performReferralStep } from './scripted/referral-actions';
import { EQ_CROWD, EQ_USERS, resetEquivalenceWorld, runWorker, useScriptClock } from './harness';

const [INVITER] = EQ_USERS;
const [INVITEE] = EQ_CROWD;
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNUP = new Date('2026-03-02T09:00:00Z');
const TIMEOUT_MS = 120_000;
const flagOn = { contributorsEnabled: true };

async function alertItems(): Promise<{ key: string; stage: number }[]> {
  const rows = await db.select().from(referralAlerts).where(eq(referralAlerts.userId, INVITER));
  return rows.flatMap((row) => row.items.map(({ key, stage }) => ({ key, stage })));
}

async function stages(): Promise<Record<string, number>> {
  const [row] = await db.select().from(referralProgress).where(eq(referralProgress.userId, INVITER));
  return row?.stages ?? {};
}

async function liveInviteRows(): Promise<string[]> {
  const rows = await db
    .select({ kind: contributionPoints.kind })
    .from(contributionPoints)
    .where(and(eq(contributionPoints.userId, INVITER), isNull(contributionPoints.revokedAt)));
  return rows.map((row) => row.kind);
}

/** An invite whose activation window closed a day ago, credited by one flag-on run. */
async function creditOneInvite(): Promise<void> {
  await performReferralStep({ kind: 'initCutoff' });
  await performReferralStep({ kind: 'invite', inviteeId: INVITEE, inviterId: INVITER });
  await performReferralStep({ kind: 'activate', inviteeId: INVITEE, activated: true });
  vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
  await runWorker(db, flagOn);
  expect(await liveInviteRows()).toEqual(['community_referral_activation']);
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  hidden.clear();
  useScriptClock(SIGNUP);
  await resetEquivalenceWorld();
  await db
    .insert(referralAccounts)
    .values({ userId: INVITER, reminders: true, celebrations: true })
    .onConflictDoUpdate({ target: referralAccounts.userId, set: { reminders: true, celebrations: true } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('referral progress gates', () => {
  it(
    'leaves a hidden inviter unadvanced on a loud page, with no alert',
    async () => {
      hidden.add(INVITER);
      await creditOneInvite();
      expect(await alertItems()).toEqual([]);
      expect(await stages()).toEqual({});
    },
    TIMEOUT_MS,
  );

  it(
    'applies a veto and its restore during a facts backfill, recording the restore silently',
    async () => {
      await creditOneInvite();
      await db.delete(referralAlerts);
      await db.delete(referralProgress);
      expect((await startContributionRebuild(db)).started).toBe(true);

      await performReferralStep({ kind: 'vetoInvite', inviteeId: INVITEE });
      await runContributionPage(db, undefined, flagOn);
      expect(await liveInviteRows()).toEqual([]);
      expect(await readContributionRebuild(db)).toMatchObject({ state: 'running', phase: 'facts' });

      // The restored row is inside the 48-hour window, which a tail page would alert for.
      await performReferralStep({ kind: 'restoreInvite', inviteeId: INVITEE });
      await runContributionPage(db, undefined, flagOn);
      expect(await liveInviteRows()).toEqual(['community_referral_activation']);
      expect(await stages()).toMatchObject({ firstInvite: 100 });
      expect(await alertItems()).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
