/**
 * Retroactive invite credit (#8409 PR 8, `referral-integration.md` 4 and
 * 11.2): invites made before the ledger knew about them are credited exactly
 * once, by whichever route sets the first cutoff.
 *
 * - While the cutoff is NULL, the worker and its hourly step write nothing,
 *   even for a dirty invite key.
 * - Route A (`start`, the plan phase) and Route B (`referral-cutoff init`,
 *   then normal worker pages) write the same rows: `earned_at` signup + 7 or
 *   + 28 days, `bucket` the signup month, the version in force at its start.
 * - An invite vetoed before the cutoff is never written.
 * - Repeating either route, a plan-only start, or the hourly step writes nothing.
 * - With the `contribution-points` flag on, the backfill moves the inviter's
 *   achievement stages and queues no alert (`recordProgress` silent).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { eq } from 'drizzle-orm';
import {
  contributionPoints,
  contributionState,
  contributionTotals,
  referralAccounts,
  referralAlerts,
  referralProgress,
  referrals,
} from '@boardsesh/db/schema';
import {
  CONTRIBUTION_KIND_FAMILIES,
  referralGroupKey,
  referralVersionFor,
  type ReferralKind,
} from '@boardsesh/contribution-points';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { enqueueContributionReplan } from '../enqueue';
import { readContributionRebuild, startContributionRebuild } from '../rebuild';
import { initReferralCutoff } from '../referral-cutoff';
import { revokeContribution } from '../revoke';
import type { ContributionRunSummary } from '../worker';
import {
  EQ_ADMIN,
  EQ_CROWD,
  EQ_USERS,
  expectLedgerMatchesPlanners,
  resetEquivalenceWorld,
  runWorker,
  snapshotLedger,
  type ComparedRow,
  useScriptClock,
} from './harness';

const [INVITER, SECOND_INVITER] = EQ_USERS;
const [FIRST, VETOED, THIRD, FOURTH, NEVER, JANUARY_ONE, JANUARY_TWO, LATE, OTHER] = EQ_CROWD;
const REFERRAL_KINDS: readonly string[] = CONTRIBUTION_KIND_FAMILIES.referral;
const ACTIVATION: ReferralKind = 'community_referral_activation';
const RETENTION: ReferralKind = 'community_referral_retention';
const DAY_MS = 24 * 60 * 60 * 1000;
/** 2026-03-02T09:00Z, the script clock: the first cutoff is this hour. */
const NOW = new Date('2026-03-02T09:00:00Z');
const TIMEOUT_MS = 120_000;

type Invite = { inviteeId: string; inviterId: string; signedUpAt: string; activated: boolean; retained: boolean };

/** Historic invites, all signed up before the ledger saw them. */
const INVITES: Invite[] = [
  { inviteeId: OTHER, inviterId: SECOND_INVITER, signedUpAt: '2025-11-20T18:00:00Z', activated: true, retained: false },
  { inviteeId: FIRST, inviterId: INVITER, signedUpAt: '2025-12-03T10:30:00Z', activated: true, retained: true },
  { inviteeId: VETOED, inviterId: INVITER, signedUpAt: '2025-12-04T10:30:00Z', activated: true, retained: true },
  { inviteeId: THIRD, inviterId: INVITER, signedUpAt: '2025-12-05T10:30:00Z', activated: true, retained: true },
  { inviteeId: FOURTH, inviterId: INVITER, signedUpAt: '2025-12-06T10:30:00Z', activated: true, retained: false },
  { inviteeId: NEVER, inviterId: INVITER, signedUpAt: '2025-12-07T10:30:00Z', activated: false, retained: false },
  { inviteeId: JANUARY_ONE, inviterId: INVITER, signedUpAt: '2026-01-15T08:00:00Z', activated: true, retained: true },
  { inviteeId: JANUARY_TWO, inviterId: INVITER, signedUpAt: '2026-01-31T23:30:00Z', activated: true, retained: false },
  // Activation is earned on 2026-03-06T12:00Z, after the first cutoff: a later hourly step writes it.
  { inviteeId: LATE, inviterId: INVITER, signedUpAt: '2026-02-27T12:00:00Z', activated: true, retained: false },
];

/** [invitee, kind, points] the first cutoff credits: the vetoed invite frees position 2 in December. */
const EXPECTED: [string, ReferralKind, number][] = [
  [OTHER, ACTIVATION, 10],
  [FIRST, ACTIVATION, 10],
  [THIRD, ACTIVATION, 10],
  [FOURTH, ACTIVATION, 10],
  [FIRST, RETENTION, 20],
  [THIRD, RETENTION, 20],
  [JANUARY_ONE, ACTIVATION, 10],
  [JANUARY_TWO, ACTIVATION, 10],
  [JANUARY_ONE, RETENTION, 20],
];

async function seedHistoricInvites(): Promise<void> {
  await db.insert(referrals).values(
    INVITES.map((invite) => {
      const signedUpAt = new Date(invite.signedUpAt);
      return {
        userId: invite.inviteeId,
        referrerId: invite.inviterId,
        signedUpAt,
        checkAfter: null,
        activatedAt: invite.activated ? new Date(signedUpAt.getTime() + 2 * DAY_MS) : null,
        retainedAt: invite.retained ? new Date(signedUpAt.getTime() + 20 * DAY_MS) : null,
      };
    }),
  );
  // Pre-vetoed while the cutoff is NULL: the window to drop farmed invites before anything is credited.
  await db.transaction(async (tx) => {
    for (const kind of [ACTIVATION, RETENTION]) {
      await revokeContribution(tx, { userId: INVITER, kind, sourceId: VETOED, reason: 'farmed', adminId: EQ_ADMIN });
    }
  });
}

async function inviteRows(): Promise<ComparedRow[]> {
  return (await snapshotLedger()).live.filter((row) => REFERRAL_KINDS.includes(String(row.kind)));
}

function signupOf(inviteeId: string): Date {
  const invite = INVITES.find((candidate) => candidate.inviteeId === inviteeId);
  if (!invite) {
    throw new Error(`No invite for ${inviteeId}`);
  }
  return new Date(invite.signedUpAt);
}

/** Every credited row, its earned_at, bucket and version, from the invite table. */
async function expectCredited(expected: [string, ReferralKind, number][]): Promise<void> {
  const rows = await inviteRows();
  const shape = (inviteeId: string, kind: ReferralKind, points: number) => {
    const signedUpAt = signupOf(inviteeId);
    const days = kind === ACTIVATION ? 7 : 28;
    const bucket = signedUpAt.toISOString().slice(0, 7);
    return {
      sourceId: inviteeId,
      kind,
      points,
      bucket,
      earnedAt: new Date(signedUpAt.getTime() + days * DAY_MS).toISOString(),
      configVersion: referralVersionFor(bucket).version,
    };
  };
  const actual = rows.map((row) => ({
    sourceId: row.sourceId,
    kind: row.kind,
    points: row.points,
    bucket: row.bucket,
    earnedAt: row.earnedAt,
    configVersion: row.configVersion,
  }));
  const byKey = (left: { sourceId: unknown; kind: unknown }, right: { sourceId: unknown; kind: unknown }) =>
    `${String(left.kind)}${String(left.sourceId)}`.localeCompare(`${String(right.kind)}${String(right.sourceId)}`);
  expect(actual.sort(byKey)).toEqual(expected.map((row) => shape(...row)).sort(byKey));
  expect(rows.some((row) => row.sourceId === VETOED || row.sourceId === NEVER)).toBe(false);
  await expectLedgerMatchesPlanners();
}

/** Start a rebuild (or a plan-only one) and run the worker until it is idle. */
async function rebuildToIdle(planOnly: boolean, contributorsEnabled = false): Promise<ContributionRunSummary[]> {
  const status = await startContributionRebuild(db, { planOnly });
  expect(status.started).toBe(true);
  const runs: ContributionRunSummary[] = [];
  while ((await readContributionRebuild(db))?.state !== 'idle') {
    runs.push(await runWorker(db, { contributorsEnabled }));
    expect(runs.length).toBeLessThan(20);
  }
  return runs;
}

function writesOf(runs: ContributionRunSummary[]): number {
  return runs.reduce(
    (sum, run) => sum + run.inserted + run.revoked + run.superseded + run.restored + run.totalsCorrected,
    0,
  );
}

async function storedCutoff(): Promise<Date | null> {
  const [state] = await db.select().from(contributionState).where(eq(contributionState.id, 1));
  return state?.referralCutoff ?? null;
}

/** The hourly step a little later, then the worker: nothing new crosses, so nothing is written. */
async function expectQuietHour(): Promise<void> {
  vi.setSystemTime(new Date(Date.now() + 60 * 60 * 1000));
  const run = await runWorker();
  expect(run.referralCutoff?.backstop).toBe(false);
  expect(writesOf([run])).toBe(0);
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock(NOW);
  await resetEquivalenceWorld();
  await seedHistoricInvites();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('retroactive invite credit', () => {
  it(
    'writes nothing while the cutoff is NULL, even for a dirty invite key',
    async () => {
      await db.transaction(async (tx) => {
        await enqueueContributionReplan(tx, referralGroupKey(FIRST), 'referral_signal');
      });
      vi.setSystemTime(new Date(NOW.getTime() + 2 * DAY_MS));
      const run = await runWorker();
      expect(run.referralCutoff).toBeNull();
      expect(await storedCutoff()).toBeNull();
      expect(await inviteRows()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'Route A: start credits every historic invite in the plan phase, once',
    async () => {
      const runs = await rebuildToIdle(false);
      expect(await storedCutoff()).toEqual(NOW);
      expect(runs.reduce((sum, run) => sum + run.inserted, 0)).toBe(EXPECTED.length);
      await expectCredited(EXPECTED);

      // A second start keeps the cutoff; a full and a plan-only rebuild write nothing.
      expect(writesOf(await rebuildToIdle(false))).toBe(0);
      expect(writesOf(await rebuildToIdle(true))).toBe(0);
      expect(await storedCutoff()).toEqual(NOW);
      await expectQuietHour();
      await expectCredited(EXPECTED);
    },
    TIMEOUT_MS,
  );

  it(
    'Route B: init credits the same rows through worker pages, and refuses a second init',
    async () => {
      const routeA = await rebuildToIdle(false).then(() => snapshotLedger());
      // The same world, ledger empty and cutoff unset, credited through init instead.
      await db.delete(contributionPoints);
      await db.delete(contributionTotals);
      await db.update(contributionState).set({ referralCutoff: null });

      const init = await initReferralCutoff(db);
      expect(init.cutoff).toEqual(NOW);
      expect(init.cohorts).toBe(4);
      const run = await runWorker();
      expect(run.inserted).toBe(EXPECTED.length);
      expect(run.referralCohorts).toBe(4);
      await expectCredited(EXPECTED);
      const routeB = await snapshotLedger();
      expect(routeB.live).toEqual(routeA.live);
      expect(routeB.totals).toEqual(routeA.totals);

      await expect(initReferralCutoff(db)).rejects.toThrow(/already set/);
      expect(writesOf([await runWorker()])).toBe(0);
      expect(writesOf(await rebuildToIdle(true))).toBe(0);
      await expectQuietHour();
    },
    TIMEOUT_MS,
  );

  it(
    'a later hourly step writes an invite earned after the first cutoff, exactly once',
    async () => {
      await initReferralCutoff(db);
      await runWorker();
      // 2026-03-06T12:30Z: the advance from 09:00 on the 2nd passes 04:00 UTC, so the backstop runs too.
      vi.setSystemTime(new Date('2026-03-06T12:30:00Z'));
      const run = await runWorker();
      expect(run.referralCutoff).toMatchObject({ to: new Date('2026-03-06T12:00:00Z'), backstop: true });
      expect(run.inserted).toBe(1);
      // LATE is the fifth December-or-later activation, but alone in its February cohort: position 1.
      await expectCredited([...EXPECTED, [LATE, ACTIVATION, 10]]);
      await expectQuietHour();
      expect(writesOf(await rebuildToIdle(false))).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    'moves achievement stages silently on both routes when the flag is on',
    async () => {
      // Opted in to both, so only `silent` keeps an alert out of the outbox.
      await db.insert(referralAccounts).values({ userId: INVITER, reminders: true, celebrations: true });
      await rebuildToIdle(false, true);
      const [routeA] = await db.select().from(referralProgress).where(eq(referralProgress.userId, INVITER));
      // Eight signups and six activations: firstInvite and crewBuilder are reached, and no alert is queued.
      expect(routeA?.stages).toMatchObject({ firstInvite: 100, crewBuilder: 100 });
      expect(await db.select().from(referralAlerts)).toEqual([]);

      await db.delete(referralProgress);
      await db.delete(contributionPoints);
      await db.delete(contributionTotals);
      await db.update(contributionState).set({ referralCutoff: null });
      await initReferralCutoff(db);
      await runWorker(db, { contributorsEnabled: true });
      const [routeB] = await db.select().from(referralProgress).where(eq(referralProgress.userId, INVITER));
      expect(routeB?.stages).toEqual(routeA?.stages);
      expect(await db.select().from(referralAlerts)).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
