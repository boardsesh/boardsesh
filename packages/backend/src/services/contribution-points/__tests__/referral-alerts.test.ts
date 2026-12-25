/**
 * When the worker's referral progress alerts (#8409 PR 8,
 * `referral-integration.md` 6.3), on the real test Postgres. The inviter is
 * opted in to reminders and celebrations, and the harness's activity step
 * skips Codex's `reconcile`, so every stage and alert here is the worker's:
 *
 * - the hourly crossing of a fresh activation is loud: one `referral_alerts`
 *   row;
 * - a revoke-only page is silent, a restore within 48 hours of the cutoff is
 *   loud, and a restore of an older row is silent;
 * - the launch backfill with the `contribution-points` flag off still moves
 *   the stages, silently, so the first loud page after the flag turns on
 *   alerts for nothing reached before it.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { eq } from 'drizzle-orm';
import { referralAccounts, referralAlerts, referralProgress, referrals } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { readContributionRebuild, startContributionRebuild } from '../rebuild';
import { performReferralStep } from './scripted/referral-actions';
import { EQ_CROWD, EQ_USERS, resetEquivalenceWorld, runWorker, useScriptClock } from './harness';

const [INVITER] = EQ_USERS;
const [INVITEE, ...HISTORIC] = EQ_CROWD;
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

/** Forget every stage and alert, so the next page's `recordProgress` shows whether it is loud. */
async function forgetProgress(): Promise<void> {
  await db.delete(referralAlerts);
  await db.delete(referralProgress);
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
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

describe('referral progress alerts from the worker', () => {
  it(
    'alerts on the hourly crossing, stays silent on a revoke, and alerts on a fresh restore only',
    async () => {
      await performReferralStep({ kind: 'initCutoff' });
      await performReferralStep({ kind: 'invite', inviteeId: INVITEE, inviterId: INVITER });
      await performReferralStep({ kind: 'activate', inviteeId: INVITEE, activated: true });
      await runWorker(db, flagOn);
      expect(await alertItems()).toEqual([]);

      vi.setSystemTime(new Date(SIGNUP.getTime() + 7 * DAY_MS));
      await runWorker(db, flagOn);
      expect(await alertItems()).toEqual([{ key: 'firstInvite', stage: 100 }]);

      await forgetProgress();
      await performReferralStep({ kind: 'vetoInvite', inviteeId: INVITEE });
      await runWorker(db, flagOn);
      expect(await stages()).toMatchObject({ firstInvite: 100 });
      expect(await alertItems()).toEqual([]);

      await forgetProgress();
      await performReferralStep({ kind: 'restoreInvite', inviteeId: INVITEE });
      await runWorker(db, flagOn);
      expect(await alertItems()).toEqual([{ key: 'firstInvite', stage: 100 }]);

      // Three days on, the restored row is older than the 48-hour window: historic, so silent.
      vi.setSystemTime(new Date(SIGNUP.getTime() + 10 * DAY_MS));
      await performReferralStep({ kind: 'vetoInvite', inviteeId: INVITEE });
      await runWorker(db, flagOn);
      await forgetProgress();
      await performReferralStep({ kind: 'restoreInvite', inviteeId: INVITEE });
      await runWorker(db, flagOn);
      expect(await stages()).toMatchObject({ firstInvite: 100 });
      expect(await alertItems()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'moves the stages silently during a flag-off backfill, so turning the flag on alerts for nothing old',
    async () => {
      // Five historic activated invites: firstInvite and crewBuilder were reached long ago.
      await db.insert(referrals).values(
        HISTORIC.slice(0, 5).map((userId, index) => {
          const signedUpAt = new Date(Date.UTC(2025, 11, 3 + index, 10));
          return {
            userId,
            referrerId: INVITER,
            signedUpAt,
            checkAfter: null,
            activatedAt: new Date(signedUpAt.getTime() + 2 * DAY_MS),
          };
        }),
      );
      // The launch rebuild (Route A) in shadow mode: the flag is off.
      expect((await startContributionRebuild(db)).started).toBe(true);
      for (let runs = 0; (await readContributionRebuild(db))?.state !== 'idle'; runs++) {
        expect(runs).toBeLessThan(20);
        await runWorker(db);
      }
      expect(await stages()).toMatchObject({ firstInvite: 100, crewBuilder: 100 });
      expect(await alertItems()).toEqual([]);

      // The flag is on. A new invite crosses its activation window: a loud page, with nothing new reached.
      await performReferralStep({ kind: 'invite', inviteeId: INVITEE, inviterId: INVITER });
      await performReferralStep({ kind: 'activate', inviteeId: INVITEE, activated: true });
      vi.setSystemTime(new Date(SIGNUP.getTime() + 7 * DAY_MS));
      await runWorker(db, flagOn);
      expect(await alertItems()).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
