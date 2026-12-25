/**
 * Rebuild equals incremental for invites (#8409 PR 8,
 * `referral-integration.md` 11.2): one inviter's twelve invitees cross the
 * taper's 3/4 and 10/11 boundaries; a deal exclusion and an admin veto each
 * free a position and give it back; the cutoff crosses the activation and
 * retention windows between hourly runs; an invitee's deletion revokes and
 * anonymises its rows and moves later invitees up; an inviter's deletion
 * takes their rows with it. Every step runs through the real write path where
 * one exists, beside climbing, rating, setting and beta actions on the same
 * accounts, with the worker after each, then `assertRebuildEquivalence`.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));
vi.mock('../../../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../../../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { like } from 'drizzle-orm';
import { contributionDirty, contributionOverrideEvents, contributionOverrides } from '@boardsesh/db/schema';
import { referralCohortGroupKey } from '@boardsesh/contribution-points';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { deleteAccountOf } from './fixtures';
import { createScriptRunner, type ScriptAction } from './scripted/actions';
import { performReferralStep, type ReferralStep } from './scripted/referral-actions';
import {
  assertRebuildEquivalence,
  EQ_CLIMBS,
  EQ_CROWD,
  EQ_USERS,
  expectLedgerMatchesPlanners,
  resetEquivalenceWorld,
  runWorker,
  snapshotLedger,
  useScriptClock,
} from './harness';

const [INVITER, SECOND_INVITER, OTHER_ONE, OTHER_TWO, LATE_ONE, LATE_TWO] = EQ_USERS;
const [CLIMB_ONE, CLIMB_TWO] = EQ_CLIMBS;
/** Twelve invitees of `INVITER`, in invite order: position n is `INVITEES[n - 1]`. */
const INVITEES = [...EQ_CROWD, LATE_ONE, LATE_TWO];
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const TIMEOUT_MS = 600_000;

const step = (referral: ReferralStep): ScriptAction => ({ kind: 'referral', step: referral });
const wait = (ms: number): ScriptAction => ({ kind: 'wait', ms });

async function invitePoints(userId: string, kind: string): Promise<number[]> {
  const rows = (await snapshotLedger()).live.filter((row) => row.userId === userId && row.kind === kind);
  // In position order: sources are the invitees, whose invite order is `INVITEES`.
  return INVITEES.flatMap((invitee) => rows.filter((row) => row.sourceId === invitee).map((row) => Number(row.points)));
}

/** Climbing, rating, setting and beta on the same accounts as the invites. */
const otherActions: ScriptAction[] = [
  { kind: 'send', label: 'crowd-1-climb', userId: EQ_CROWD[0], climbUuid: CLIMB_ONE, quality: 3 },
  { kind: 'send', label: 'inviter-climb', userId: INVITER, climbUuid: CLIMB_TWO, quality: 2 },
  { kind: 'send', label: 'late-climb', userId: LATE_ONE, climbUuid: CLIMB_ONE, quality: 3 },
  { kind: 'beta', label: 'crowd-1-climb', link: 'https://www.instagram.com/p/eq-referral', verified: true },
];

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock();
  await resetEquivalenceWorld();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('contribution points rebuild equals incremental: invites', () => {
  it(
    'tapers, frees and gives back positions, and follows deletions',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll([
        step({ kind: 'initCutoff' }),
        ...INVITEES.map((inviteeId, index) => step({ kind: 'invite', inviteeId, inviterId: INVITER, deal: index < 2 })),
        step({ kind: 'invite', inviteeId: OTHER_ONE, inviterId: SECOND_INVITER }),
        step({ kind: 'invite', inviteeId: OTHER_TWO, inviterId: SECOND_INVITER }),
        ...otherActions,
        ...[...INVITEES, OTHER_ONE].map((inviteeId) => step({ kind: 'activate', inviteeId, activated: true })),
        ...INVITEES.slice(0, 4).map((inviteeId) => step({ kind: 'retain', inviteeId, retained: true })),
      ]);
      // The activation windows end 7 days after signup: two hours short, nothing is written yet.
      await runner.run(wait(7 * DAY_MS - 2 * HOUR_MS));
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([]);
      await runner.run(wait(3 * HOUR_MS));
      // Positions 1-3 earn 10, 4-10 earn 5, 11 and 12 earn 2: the 3/4 and 10/11 boundaries.
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([
        10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 2, 2,
      ]);
      expect(await invitePoints(INVITER, 'community_referral_retention')).toEqual([]);
      await expectLedgerMatchesPlanners();

      // A deal exclusion frees position 2: invitee 4 moves into the top tier and invitee 11 into the second.
      await runner.run(step({ kind: 'dealExclusion', inviteeId: INVITEES[1], excluded: true }));
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([
        10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 2,
      ]);
      // A veto frees another: invitee 12 reaches position 10.
      await runner.run(step({ kind: 'vetoInvite', inviteeId: INVITEES[4] }));
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([10, 10, 10, 5, 5, 5, 5, 5, 5, 5]);

      // Day 28: retention follows the same positions.
      await runner.run(wait(21 * DAY_MS));
      expect(await invitePoints(INVITER, 'community_referral_retention')).toEqual([20, 20, 20]);

      // Both are given back: the original twelve positions and prices return.
      await runner.runAll([
        step({ kind: 'restoreInvite', inviteeId: INVITEES[4] }),
        step({ kind: 'dealExclusion', inviteeId: INVITEES[1], excluded: false }),
      ]);
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([
        10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 2, 2,
      ]);
      expect(await invitePoints(INVITER, 'community_referral_retention')).toEqual([20, 20, 20, 10]);

      // A cleared activation and a deleted invitee each move the later invitees up.
      await runner.runAll([
        step({ kind: 'activate', inviteeId: INVITEES[2], activated: false }),
        { kind: 'deleteAccount', userId: INVITEES[6] },
      ]);
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([10, 10, 10, 5, 5, 5, 5, 5, 5, 5]);
      expect(await invitePoints(INVITER, 'community_referral_retention')).toEqual([20, 20, 20]);

      // The second inviter's account goes, and their invite rows with it.
      await runner.run({ kind: 'deleteAccount', userId: SECOND_INVITER });
      expect((await snapshotLedger()).live.filter((row) => row.userId === SECOND_INVITER)).toEqual([]);

      const deleted = runner.deleted();
      await assertRebuildEquivalence(deleted);
      const overrides = [
        ...(await db.select().from(contributionOverrides)),
        ...(await db.select().from(contributionOverrideEvents)),
      ];
      expect(overrides.filter((row) => deleted.userIds.includes(row.sourceId))).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'commits and clears a cohort key whose inviter is deleted before the worker reads it',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll([
        step({ kind: 'initCutoff' }),
        step({ kind: 'invite', inviteeId: OTHER_ONE, inviterId: SECOND_INVITER }),
        step({ kind: 'activate', inviteeId: OTHER_ONE, activated: true }),
        { kind: 'send', label: 'second-climb', userId: SECOND_INVITER, climbUuid: CLIMB_ONE, quality: 3 },
        wait(6 * DAY_MS),
      ]);
      // A day later the hourly step enqueues the cohort; the inviter goes before any page reads it.
      vi.setSystemTime(new Date(Date.now() + DAY_MS));
      await performReferralStep({ kind: 'advanceCutoff' });
      const cohortKey = referralCohortGroupKey(SECOND_INVITER, '2026-03');
      expect((await db.select().from(contributionDirty)).map((row) => row.groupKey)).toContain(cohortKey);
      await deleteAccountOf(SECOND_INVITER);
      await runWorker();
      expect(await db.select().from(contributionDirty).where(like(contributionDirty.groupKey, 'referral%'))).toEqual(
        [],
      );
      expect((await snapshotLedger()).live.filter((row) => row.userId === SECOND_INVITER)).toEqual([]);
      await assertRebuildEquivalence({ ...runner.deleted(), userIds: [SECOND_INVITER] });
    },
    TIMEOUT_MS,
  );

  it(
    'reprices a later invitee when an earlier one activates late',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll([
        step({ kind: 'initCutoff' }),
        ...INVITEES.slice(0, 4).map((inviteeId) => step({ kind: 'invite', inviteeId, inviterId: INVITER })),
        ...INVITEES.slice(1, 4).map((inviteeId) => step({ kind: 'activate', inviteeId, activated: true })),
        wait(8 * DAY_MS),
      ]);
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([10, 10, 10]);
      // A late sync activates invitee 1: invitee 4 drops to position 4, same identity, new points.
      await runner.run(step({ kind: 'activate', inviteeId: INVITEES[0], activated: true }));
      expect(await invitePoints(INVITER, 'community_referral_activation')).toEqual([10, 10, 10, 5]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
