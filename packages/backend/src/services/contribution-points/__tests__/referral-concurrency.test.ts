/**
 * Invite points beside Codex's referral writers (#8409 PR 8,
 * `referral-integration.md` 5.5), on the real test Postgres:
 *
 * - `refreshClaim` and a worker page on the same inviter both commit: the
 *   page's `lockInviters` and Codex's `lockAccount` take `referral_accounts`
 *   in one order, so one waits for the other and neither times out;
 * - `claimReferral` beside the worker commits;
 * - a deleted inviter's cohort key clears on a tail page and in a rebuild,
 *   and `lockInviters` skips the missing account instead of recreating it;
 * - an account deletion waits for a page that holds the inviter, then runs;
 * - a page that holds the inviter can still make a foreign-key write for them
 *   (`referral_progress`, totals, ledger) while that deletion waits: the
 *   `users` `KEY SHARE` lock makes the deletion wait before it locks the
 *   `users` row, so the two never deadlock.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));
// The sweep's activity read scans ticks; these cases set its answer directly.
vi.mock('../../referrals/activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../referrals/activity')>()),
  readReferralActivity: vi.fn(),
}));

import { eq, inArray, like, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  contributionDirty,
  referralAccounts,
  referralNames,
  referralProgress,
  referrals,
  users,
} from '@boardsesh/db/schema';
import { referralCohortGroupKey, referralGroupKey } from '@boardsesh/contribution-points';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { userMutations } from '../../../graphql/resolvers/users/mutations';
import { claimReferral } from '../../referrals/accounts';
import { readReferralActivity } from '../../referrals/activity';
import { refreshClaim } from '../../referrals/sweep';
import { enqueueContributionReplan } from '../enqueue';
import { readContributionRebuild, startContributionRebuild } from '../rebuild';
import { lockInviters } from '../referral-progress';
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
} from './harness';

const [INVITER, SECOND_INVITER] = EQ_USERS;
const [EARNED, FLIPPING, CLAIMANT] = EQ_CROWD;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH = '2026-03';
const TIMEOUT_MS = 120_000;
const pageOptions = { contributorsEnabled: true };

/** One earned invite (`EARNED`) and one waiting on the sweep (`FLIPPING`), both `INVITER`'s. */
async function seedInviter(): Promise<void> {
  await performReferralStep({ kind: 'initCutoff' });
  await performReferralStep({ kind: 'invite', inviteeId: EARNED, inviterId: INVITER });
  await performReferralStep({ kind: 'invite', inviteeId: FLIPPING, inviterId: INVITER });
  await performReferralStep({ kind: 'activate', inviteeId: EARNED, activated: true });
  vi.setSystemTime(new Date(Date.now() + 8 * DAY_MS));
  await runWorker();
  await db
    .update(referrals)
    .set({ checkAfter: new Date(Date.now() - 1000) })
    .where(eq(referrals.userId, FLIPPING));
}

/** The sweep's write for `FLIPPING`, activated or not. */
async function sweepFlipping(activated: boolean): Promise<void> {
  const now = new Date();
  vi.mocked(readReferralActivity).mockResolvedValue({
    activatedAt: activated ? new Date(now.getTime() - 60_000) : null,
    retainedAt: null,
    needsReview: false,
  });
  const [row] = await db.select().from(referrals).where(eq(referrals.userId, FLIPPING));
  await refreshClaim({ ...row, checkAfter: new Date(now.getTime() - 1000) }, now);
  await db
    .update(referrals)
    .set({ checkAfter: new Date(now.getTime() - 1000) })
    .where(eq(referrals.userId, FLIPPING));
}

/** A page that touches `INVITER`: the earned invite's key. */
async function enqueueInviterKey(): Promise<void> {
  await db.transaction((tx) => enqueueContributionReplan(tx, referralGroupKey(EARNED), 'test'));
}

/** The resolver's deletion, without the test-only tick foreign keys (these accounts have no ticks). */
async function deleteAccount(userId: string): Promise<void> {
  const context = { connectionId: 'cp-concurrency', transport: 'http', isAuthenticated: true, userId };
  await userMutations.deleteAccount(undefined, { input: { removeSetterName: false } }, context as ConnectionContext);
}

/** Hold `lockInviters(ids)` in an open transaction until `release` is called. */
async function holdInviters(ids: string[]) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let signalLocked: (locked: Set<string>) => void = () => undefined;
  const locked = new Promise<Set<string>>((resolve) => {
    signalLocked = resolve;
  });
  const done = db.transaction(async (tx) => {
    signalLocked(await lockInviters(tx, ids));
    await gate;
  });
  return { locked: await locked, release, done };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait until some session of this test database waits on a lock (the deletion). */
async function untilLockWait(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if ((row?.waiting ?? 0) > 0) {
      return;
    }
    await pause(25);
  }
  throw new Error('No session started waiting on a lock');
}

async function referralKeys(): Promise<string[]> {
  const rows = await db.select().from(contributionDirty).where(like(contributionDirty.groupKey, 'referral%'));
  return rows.map((row) => row.groupKey);
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock();
  await resetEquivalenceWorld();
  await seedInviter();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('invite points beside the referral writers', () => {
  it(
    'commits refreshClaim and a worker page on the same inviter, in either order',
    async () => {
      for (const activated of [true, false, true]) {
        await enqueueInviterKey();
        // Both commit; a deadlock or a lock timeout would reject one of them.
        await Promise.all([runContributionPage(db, undefined, pageOptions), sweepFlipping(activated)]);
      }
      // The page holds the inviter: the sweep waits for its commit, then runs.
      const held = await holdInviters([INVITER]);
      let swept = false;
      const sweep = sweepFlipping(false).then(() => {
        swept = true;
      });
      await pause(300);
      expect(swept).toBe(false);
      held.release();
      await Promise.all([held.done, sweep]);
      expect(swept).toBe(true);

      await runWorker(db, pageOptions);
      expect(await referralKeys()).toEqual([]);
      await expectLedgerMatchesPlanners();
    },
    TIMEOUT_MS,
  );

  it(
    'commits claimReferral beside the worker',
    async () => {
      await db.insert(referralNames).values({ name: 'eqinviter', userId: INVITER });
      await db
        .update(users)
        .set({ createdAt: new Date(Date.now() - 60_000) })
        .where(eq(users.id, CLAIMANT));
      await enqueueInviterKey();
      const [claimed] = await Promise.all([claimReferral(CLAIMANT, 'eqinviter'), runWorker(db, pageOptions)]);
      expect(claimed).toBe(true);
      await runWorker(db, pageOptions);
      await expectLedgerMatchesPlanners();
    },
    TIMEOUT_MS,
  );

  it(
    'clears a deleted inviter’s cohort key on a tail page and in a rebuild, without recreating the account',
    async () => {
      const cohort = referralCohortGroupKey(INVITER, MONTH);
      await deleteAccount(INVITER);
      await runWorker();

      const enqueueCohort = () => db.transaction((tx) => enqueueContributionReplan(tx, cohort, 'test'));
      await enqueueCohort();
      await runContributionPage(db, undefined, pageOptions);
      expect(await referralKeys()).toEqual([]);

      await enqueueCohort();
      await startContributionRebuild(db);
      while ((await readContributionRebuild(db))?.state !== 'idle') {
        await runWorker(db, pageOptions);
      }
      expect(await referralKeys()).toEqual([]);

      const locked = await db.transaction((tx) => lockInviters(tx, [INVITER, SECOND_INVITER]));
      expect([...locked]).toEqual([SECOND_INVITER]);
      expect(await db.select().from(referralAccounts).where(eq(referralAccounts.userId, INVITER))).toEqual([]);
      expect((await snapshotLedger()).live.filter((row) => row.userId === INVITER)).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'makes an account deletion wait for a page that holds the inviter',
    async () => {
      const held = await holdInviters([INVITER]);
      expect([...held.locked]).toEqual([INVITER]);
      let deleted = false;
      const deletion = deleteAccount(INVITER).then(() => {
        deleted = true;
      });
      await pause(300);
      expect(deleted).toBe(false);
      held.release();
      await Promise.all([held.done, deletion]);
      expect(
        await db
          .select()
          .from(users)
          .where(inArray(users.id, [INVITER])),
      ).toEqual([]);

      // A real page racing a deletion of the other inviter: both commit.
      await performReferralStep({ kind: 'invite', inviteeId: CLAIMANT, inviterId: SECOND_INVITER });
      await db.transaction((tx) => enqueueContributionReplan(tx, referralGroupKey(CLAIMANT), 'test'));
      await Promise.all([runContributionPage(db, undefined, pageOptions), deleteAccount(SECOND_INVITER)]);
      await runWorker(db, pageOptions);
      expect(await referralKeys()).toEqual([]);
      const live = (await snapshotLedger()).live.map((row) => row.userId);
      expect(live.filter((userId) => userId === INVITER || userId === SECOND_INVITER)).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'lets a page that holds the inviter write for them while their deletion waits',
    async () => {
      // The page's foreign-key write below inserts, so the inviter has no progress row yet.
      await db.delete(referralProgress).where(eq(referralProgress.userId, INVITER));
      let deletion: Promise<void> = Promise.resolve();
      await db.transaction(async (tx) => {
        // Detect a deadlock here first, so it fails this transaction instead of a retried deletion.
        await tx.execute(sql`select set_config('deadlock_timeout', '50ms', true)`);
        expect([...(await lockInviters(tx, [INVITER]))]).toEqual([INVITER]);
        deletion = deleteAccount(INVITER);
        await untilLockWait();
        // `recordProgress`'s insert: its foreign-key check needs `KEY SHARE` on the inviter's `users` row.
        await tx.insert(referralProgress).values({ userId: INVITER, stages: {} });
      });
      await deletion;
      expect(await db.select().from(users).where(eq(users.id, INVITER))).toEqual([]);
      expect(await db.select().from(referralProgress).where(eq(referralProgress.userId, INVITER))).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
