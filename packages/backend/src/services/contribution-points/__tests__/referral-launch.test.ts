/**
 * The launch of invite points, end to end on the real test Postgres (#8409
 * PR 8, `referral-integration.md` 4, 6.3 and 8.2). Every invite here was
 * recorded before the ledger knew about it (`check_after` NULL, so no hook
 * will ever enqueue it), and the inviters are opted in to reminders and
 * celebrations, so only `silent` keeps an alert out of the outbox.
 *
 * Route A walks a fresh deploy: the first run asks for a rebuild, hours of
 * runs with a NULL cutoff (through a 04:00 backstop) write nothing, `start`
 * sets the first cutoff with the `contribution-points` flag off, and the
 * cutoff advances between the rebuild's facts and plan pages. Route B starts
 * from a live ledger with the flag on and credits through `referral-cutoff
 * init`. Both must:
 *
 * - credit every eligible historic invite once, at its taper position (3/4
 *   and 10/11 crossed), `earned_at` signup + 7 or + 28 days, bucket the
 *   signup month, never an excluded or unactivated invite or a vetoed kind;
 * - never write a row twice: no revoked or superseded referral row exists;
 * - queue no alert for history: only the invite that crosses its window
 *   after the first cutoff may alert, once, for its own inviter;
 * - write nothing on a repeated run, a backstop or a plan-only rebuild.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { eq, inArray, like } from 'drizzle-orm';
import {
  contributionDirty,
  contributionPoints,
  contributionState,
  referralAccounts,
  referralAlerts,
  referralProgress,
  referrals,
  users,
} from '@boardsesh/db/schema';
import {
  CONTRIBUTION_KIND_FAMILIES,
  referralGroupKey,
  referralVersionFor,
  type ReferralKind,
} from '@boardsesh/contribution-points';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { recordProgress } from '../../referrals/alerts';
import { getCounts } from '../../referrals/dashboard';
import { enqueueContributionReplan } from '../enqueue';
import { readContributionRebuild, runRebuildPage, startContributionRebuild } from '../rebuild';
import { advanceReferralCutoff, initReferralCutoff, readReferralCutoff } from '../referral-cutoff';
import { revokeContribution } from '../revoke';
import { runContributionPage } from '../tail';
import { runContributionPoints, type ContributionRunSummary } from '../worker';
import {
  EQ_ADMIN,
  EQ_CROWD,
  EQ_USERS,
  expectLedgerMatchesPlanners,
  resetEquivalenceWorld,
  runWorker,
  useScriptClock,
} from './harness';

const [BIG, SECOND] = EQ_USERS;
/** BIG's invitees: 14 in October 2025, one in November. */
const LAUNCH = Array.from({ length: 15 }, (_, index) => `cp-launch-${String(index).padStart(2, '0')}`);
const [HISTORIC, MID, NEW, IDLE_ONE, IDLE_TWO] = EQ_CROWD;
const ACTIVATION: ReferralKind = 'community_referral_activation';
const RETENTION: ReferralKind = 'community_referral_retention';
const REFERRAL_KINDS = [...CONTRIBUTION_KIND_FAMILIES.referral];
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 180_000;
const flagOff = { contributorsEnabled: false };
const flagOn = { contributorsEnabled: true };

type Invite = {
  inviteeId: string;
  inviterId: string;
  signedUpAt: Date;
  activated: boolean;
  retained: boolean;
  excluded?: boolean;
  needsReview?: boolean;
};

const october = (index: number) => new Date(Date.UTC(2025, 9, 1 + index, 10));
const EXCLUDED = LAUNCH[3];
const UNACTIVATED = LAUNCH[7];
/** Activated, not retained: position 11 earns activation only. */
const UNRETAINED = LAUNCH[12];
/** Its retention is vetoed before the first cutoff; it keeps position 1. */
const RETENTION_VETOED = LAUNCH[0];

const INVITES: Invite[] = [
  ...LAUNCH.slice(0, 14).map((inviteeId, index) => ({
    inviteeId,
    inviterId: BIG,
    signedUpAt: october(index),
    activated: inviteeId !== UNACTIVATED,
    retained: inviteeId !== UNACTIVATED && inviteeId !== UNRETAINED,
    excluded: inviteeId === EXCLUDED,
    // Pending review earns on activated_at alone (owner decision 2).
    needsReview: index === 5,
  })),
  {
    inviteeId: LAUNCH[14],
    inviterId: BIG,
    signedUpAt: new Date('2025-11-05T10:00:00Z'),
    activated: true,
    retained: true,
  },
  // SECOND's February cohort: five signups, so its counts are visible (the 5-signup floor).
  {
    inviteeId: HISTORIC,
    inviterId: SECOND,
    signedUpAt: new Date('2026-02-01T08:00:00Z'),
    activated: true,
    retained: true,
  },
  // Activation earned 2026-03-02T20:00Z: after Route A's first cutoff, before the next advance.
  { inviteeId: MID, inviterId: SECOND, signedUpAt: new Date('2026-02-23T20:00:00Z'), activated: true, retained: false },
  // Activation earned 2026-03-04T12:00Z: the first invite to cross after launch, with the flag on.
  { inviteeId: NEW, inviterId: SECOND, signedUpAt: new Date('2026-02-25T12:00:00Z'), activated: true, retained: false },
  {
    inviteeId: IDLE_ONE,
    inviterId: SECOND,
    signedUpAt: new Date('2026-02-26T12:00:00Z'),
    activated: false,
    retained: false,
  },
  {
    inviteeId: IDLE_TWO,
    inviterId: SECOND,
    signedUpAt: new Date('2026-02-27T12:00:00Z'),
    activated: false,
    retained: false,
  },
];

/** [invitee, kind, points]: October positions 1-3 pay 10/20, 4-10 pay 5/10, 11+ pay 2/5. */
const CREDITED_AT_FIRST_CUTOFF: [string, ReferralKind, number][] = [
  ...[0, 1, 2].map((index): [string, ReferralKind, number] => [LAUNCH[index], ACTIVATION, 10]),
  ...[4, 5, 6, 8, 9, 10, 11].map((index): [string, ReferralKind, number] => [LAUNCH[index], ACTIVATION, 5]),
  [LAUNCH[12], ACTIVATION, 2],
  [LAUNCH[13], ACTIVATION, 2],
  ...[1, 2].map((index): [string, ReferralKind, number] => [LAUNCH[index], RETENTION, 20]),
  ...[4, 5, 6, 8, 9, 10, 11].map((index): [string, ReferralKind, number] => [LAUNCH[index], RETENTION, 10]),
  [LAUNCH[13], RETENTION, 5],
  // November is its own cohort: position 1 again.
  [LAUNCH[14], ACTIVATION, 10],
  [LAUNCH[14], RETENTION, 20],
  [HISTORIC, ACTIVATION, 10],
  [HISTORIC, RETENTION, 20],
];
const WITH_MID: [string, ReferralKind, number][] = [...CREDITED_AT_FIRST_CUTOFF, [MID, ACTIVATION, 10]];
const WITH_NEW: [string, ReferralKind, number][] = [...WITH_MID, [NEW, ACTIVATION, 10]];

async function seedHistoricInvites(): Promise<void> {
  await db.delete(users).where(inArray(users.id, LAUNCH));
  const created = new Date('2025-09-01T00:00:00Z');
  await db
    .insert(users)
    .values(LAUNCH.map((id) => ({ id, email: `${id}@test.com`, name: id, createdAt: created, updatedAt: created })));
  await db.insert(referrals).values(
    INVITES.map((invite) => ({
      userId: invite.inviteeId,
      referrerId: invite.inviterId,
      signedUpAt: invite.signedUpAt,
      checkAfter: null,
      excluded: invite.excluded ?? false,
      needsReview: invite.needsReview ?? false,
      activatedAt: invite.activated ? new Date(invite.signedUpAt.getTime() + DAY_MS) : null,
      retainedAt: invite.retained ? new Date(invite.signedUpAt.getTime() + 5 * DAY_MS) : null,
    })),
  );
  await db
    .insert(referralAccounts)
    .values([BIG, SECOND].map((userId) => ({ userId, reminders: true, celebrations: true })));
  await db.transaction(async (tx) => {
    // The stages Codex's own reconcile recorded (and pushed) when these invites happened.
    for (const inviterId of [BIG, SECOND]) {
      await recordProgress(tx, inviterId, await getCounts(tx, inviterId), null, { silent: true });
    }
    // The runbook's pre-veto window: placed while the cutoff is still NULL.
    await revokeContribution(tx, {
      userId: BIG,
      kind: RETENTION,
      sourceId: RETENTION_VETOED,
      reason: 'farmed',
      adminId: EQ_ADMIN,
    });
  });
}

async function everyReferralRow() {
  return db.select().from(contributionPoints).where(inArray(contributionPoints.kind, REFERRAL_KINDS));
}

/** Exactly these rows, each once, never revoked or superseded on the way, matching the planners. */
async function expectCreditedOnce(expected: [string, ReferralKind, number][]): Promise<void> {
  const rows = await everyReferralRow();
  expect(rows.filter((row) => row.revokedAt !== null)).toEqual([]);
  const actual = rows.map((row) => ({
    sourceId: row.sourceId,
    userId: row.userId,
    kind: row.kind,
    points: row.points,
    bucket: row.bucket,
    earnedAt: row.earnedAt.toISOString(),
    configVersion: row.configVersion,
  }));
  const wanted = expected.map(([inviteeId, kind, points]) => {
    const invite = INVITES.find((candidate) => candidate.inviteeId === inviteeId);
    if (!invite) {
      throw new Error(`No invite for ${inviteeId}`);
    }
    const bucket = invite.signedUpAt.toISOString().slice(0, 7);
    const days = kind === ACTIVATION ? 7 : 28;
    return {
      sourceId: inviteeId,
      userId: invite.inviterId,
      kind,
      points,
      bucket,
      earnedAt: new Date(invite.signedUpAt.getTime() + days * DAY_MS).toISOString(),
      configVersion: referralVersionFor(bucket).version,
    };
  });
  const order = (left: { kind: string; sourceId: string }, right: { kind: string; sourceId: string }) =>
    `${left.kind}|${left.sourceId}`.localeCompare(`${right.kind}|${right.sourceId}`);
  expect(actual.sort(order)).toEqual(wanted.sort(order));
  await expectLedgerMatchesPlanners();
}

async function alerts(): Promise<{ userId: string; items: { key: string; stage: number }[] }[]> {
  const rows = await db.select().from(referralAlerts);
  return rows.map((row) => ({ userId: row.userId, items: row.items.map(({ key, stage }) => ({ key, stage })) }));
}

async function stagesOf(userId: string): Promise<Record<string, number>> {
  const [row] = await db.select().from(referralProgress).where(eq(referralProgress.userId, userId));
  return row?.stages ?? {};
}

function writesOf(runs: readonly ContributionRunSummary[]): number {
  return runs.reduce(
    (sum, run) => sum + run.inserted + run.revoked + run.superseded + run.restored + run.totalsCorrected,
    0,
  );
}

async function runAt(at: string, options = flagOff): Promise<ContributionRunSummary> {
  vi.setSystemTime(new Date(at));
  return runWorker(db, options);
}

/** One tail page and one rebuild page, as a run that hits its budget at once. */
async function runOnePageAt(at: string): Promise<ContributionRunSummary> {
  vi.setSystemTime(new Date(at));
  return runContributionPoints({ environment: {}, database: db, budgetMs: 0, ...flagOff });
}

async function rebuildToIdle(planOnly: boolean, options = flagOff): Promise<ContributionRunSummary[]> {
  expect((await startContributionRebuild(db, { planOnly, now: new Date() })).started).toBe(true);
  const runs: ContributionRunSummary[] = [];
  while ((await readContributionRebuild(db))?.state !== 'idle') {
    runs.push(await runWorker(db, options));
    expect(runs.length).toBeLessThan(20);
  }
  return runs;
}

async function storedCutoff(): Promise<Date | null> {
  return readReferralCutoff(db);
}

/** After launch: a backstop day and the first post-launch crossing, which alerts its own inviter once. */
async function expectQuietThenOneAlert(): Promise<void> {
  const backstop = await runAt('2026-03-04T05:00:00Z', flagOn);
  expect(backstop.referralCutoff?.backstop).toBe(true);
  expect(writesOf([backstop])).toBe(0);
  const before = await alerts();

  const crossing = await runAt('2026-03-04T12:30:00Z', flagOn);
  expect(crossing.inserted).toBe(1);
  await expectCreditedOnce(WITH_NEW);
  // NEW is SECOND's third contributor: Community builder is reached now, by SECOND only.
  expect((await alerts()).slice(before.length)).toEqual([
    { userId: SECOND, items: [{ key: 'communityBuilder', stage: 100 }] },
  ]);

  // Nothing repeats: the next hour, a plan-only rebuild, and the next backstop write and alert nothing.
  expect(writesOf([await runAt('2026-03-04T13:30:00Z', flagOn)])).toBe(0);
  expect(writesOf(await rebuildToIdle(true, flagOn))).toBe(0);
  expect(writesOf([await runAt('2026-03-05T04:30:00Z', flagOn)])).toBe(0);
  expect(await alerts()).toHaveLength(before.length + 1);
  await expectCreditedOnce(WITH_NEW);
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock(new Date('2026-03-01T09:10:00Z'));
  await resetEquivalenceWorld();
  await seedHistoricInvites();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await db.delete(referrals);
  await db.delete(users).where(inArray(users.id, LAUNCH));
});

describe('the invite points launch', () => {
  it(
    'Route A: a fresh deploy credits history once through start, silently, with the flag off',
    async () => {
      // A fresh deploy: no worker state yet. The first run asks for a rebuild and writes nothing.
      await db.delete(contributionState);
      await db.delete(contributionDirty);
      const first = await runAt('2026-03-01T09:10:00Z');
      expect(first.referralCutoff).toBeNull();
      expect((await readContributionRebuild(db))?.state).toBe('requested');

      // Hours with a NULL cutoff, through a 04:00 boundary and a dirty invite key: still nothing.
      await db.transaction((tx) => enqueueContributionReplan(tx, referralGroupKey(HISTORIC), 'referral_signal'));
      for (const at of ['2026-03-01T12:00:00Z', '2026-03-02T05:30:00Z']) {
        expect((await runAt(at)).referralCutoff).toBeNull();
      }
      expect(await storedCutoff()).toBeNull();
      expect(await everyReferralRow()).toEqual([]);

      // The operator starts the launch rebuild: the first cutoff is this hour.
      vi.setSystemTime(new Date('2026-03-02T09:20:00Z'));
      const status = await startContributionRebuild(db, { now: new Date() });
      expect(status).toMatchObject({ started: true, referralCutoffSet: true });
      expect(await storedCutoff()).toEqual(new Date('2026-03-02T09:00:00Z'));
      expect((await runOnePageAt('2026-03-02T09:30:00Z')).rebuildPhase).toBe('facts');

      // The next run is the next morning: the cutoff advances (a backstop) before either page reads it.
      vi.setSystemTime(new Date('2026-03-03T06:10:00Z'));
      expect(await advanceReferralCutoff(db)).toMatchObject({ to: new Date('2026-03-03T06:00:00Z'), backstop: true });
      // The facts are whole, so the tail replans again (holdsLedgerWrites) and credits the backstop's
      // cohorts before the plan page reaches the inviters; the plan page then finds nothing to change.
      // The flag is on for this one page: MID's row is inside the 48-hour window, yet a running
      // rebuild records progress silently, so Route A stays as quiet as its plan pages.
      expect((await runContributionPage(db, undefined, flagOn)).inserted).toBe(WITH_MID.length);
      expect(await alerts()).toEqual([]);
      const plan = await runRebuildPage(db, flagOff);
      expect(plan).toMatchObject({ phase: 'plan', inserted: 0 });
      for (let runs = 0; (await readContributionRebuild(db))?.state !== 'idle'; runs++) {
        expect(runs).toBeLessThan(20);
        await runAt('2026-03-03T06:20:00Z');
      }
      expect(writesOf([await runAt('2026-03-03T06:30:00Z')])).toBe(0);
      expect(await db.select().from(contributionDirty).where(like(contributionDirty.groupKey, 'referral%'))).toEqual(
        [],
      );
      await expectCreditedOnce(WITH_MID);

      // Shadow mode moved the stages, Community builder included, and queued no alert.
      expect(await alerts()).toEqual([]);
      expect(await stagesOf(BIG)).toMatchObject({ communityBuilder: 100, crewBuilder: 100, regularCrew: 100 });
      expect(await stagesOf(SECOND)).toMatchObject({ communityBuilder: 50 });

      // The flag turns on.
      await expectQuietThenOneAlert();
    },
    TIMEOUT_MS,
  );

  it(
    'Route B: init on a live ledger with the flag on credits the same rows, alerting only the fresh crossing',
    async () => {
      // PR 8 deploys onto a live ledger: the cutoff is NULL, so even a flag-on run with a dirty key writes nothing.
      await db.transaction((tx) => enqueueContributionReplan(tx, referralGroupKey(MID), 'referral_signal'));
      expect((await runAt('2026-03-03T06:05:00Z', flagOn)).referralCutoff).toBeNull();
      expect(await everyReferralRow()).toEqual([]);

      vi.setSystemTime(new Date('2026-03-03T06:10:00Z'));
      const init = await initReferralCutoff(db, new Date());
      expect(init).toEqual({ cutoff: new Date('2026-03-03T06:00:00Z'), cohorts: 3 });
      const credit = await runAt('2026-03-03T06:10:00Z', flagOn);
      expect(credit.inserted).toBe(WITH_MID.length);
      await expectCreditedOnce(WITH_MID);

      // MID's activation was earned 10 hours before the cutoff, inside the 48-hour window: SECOND's page
      // is loud, once. Every other row is months old, so BIG's page is silent.
      expect(await alerts()).toEqual([{ userId: SECOND, items: [{ key: 'communityBuilder', stage: 50 }] }]);
      expect(await stagesOf(BIG)).toMatchObject({ communityBuilder: 100 });

      await expect(initReferralCutoff(db, new Date())).rejects.toThrow(/already set/);
      expect(writesOf([await runAt('2026-03-03T06:40:00Z', flagOn)])).toBe(0);
      await expectQuietThenOneAlert();
    },
    TIMEOUT_MS,
  );

  it(
    'Route B: a fresh invite on a page of old ones alerts only a goal the fresh row crosses',
    async () => {
      // BIG's 13 historic contributors reached Community builder months ago. One more invite's
      // activation was earned 8 hours before the first cutoff: BIG's page is loud, for nothing new.
      const [fresh] = EQ_CROWD.slice(5);
      const signedUpAt = new Date('2026-02-23T22:00:00Z');
      await db.insert(referrals).values({
        userId: fresh,
        referrerId: BIG,
        signedUpAt,
        checkAfter: null,
        activatedAt: new Date(signedUpAt.getTime() + DAY_MS),
      });
      vi.setSystemTime(new Date('2026-03-03T06:10:00Z'));
      await initReferralCutoff(db, new Date());
      await runAt('2026-03-03T06:10:00Z', flagOn);
      expect((await everyReferralRow()).filter((row) => row.sourceId === fresh)).toHaveLength(1);
      expect(await stagesOf(BIG)).toMatchObject({ communityBuilder: 100 });
      expect((await alerts()).filter((alert) => alert.userId === BIG)).toEqual([]);
      expect(await alerts()).toEqual([{ userId: SECOND, items: [{ key: 'communityBuilder', stage: 50 }] }]);
    },
    TIMEOUT_MS,
  );
});
