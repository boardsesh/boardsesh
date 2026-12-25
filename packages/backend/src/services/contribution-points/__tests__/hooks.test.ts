/**
 * The non-tick writers that replan contribution points (#8409, plan 5.5),
 * through the real write paths on the real test Postgres: each change drops
 * its key in `contribution_dirty`, the worker revokes what stopped earning,
 * and undoing the change restores the same rows (never new ones).
 *
 * The sender has sent climbs by all three setters and rated the third, so
 * the third setter's climb holds setting rows and the sender holds rating rows.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  boardClimbAliases,
  boardClimbs,
  climbProposals,
  contributionDirty,
  contributionOverrides,
  referralAccounts,
  referralBonuses,
  referralDeals,
  referralReviews,
  referrals,
  users,
} from '@boardsesh/db/schema';
import { contributionBetaKey, contributionClimbStateKey, contributionTickKey } from '@boardsesh/db/queries';
import {
  climberClimbGroupKey,
  climberWeekGroupKey,
  climbStateGroupKey,
  posterClimbGroupKey,
  raterClimbAngleGroupKey,
  referralGroupKey,
  setterClimbGroupKey,
} from '@boardsesh/contribution-points';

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
// The sweep's activity read scans ticks; the referral hook cases set its answer directly.
vi.mock('../../referrals/activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../referrals/activity')>()),
  readReferralActivity: vi.fn(),
}));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { climbMutations } from '../../../graphql/resolvers/climbs/mutations';
import { applyProposalEffect, revertProposalEffect } from '../../../graphql/resolvers/social/proposals/effects';
import { setContentPrivacy } from '../../privacy';
import { setExclusion } from '../../referrals/admin';
import { readReferralActivity } from '../../referrals/activity';
import { refreshClaim } from '../../referrals/sweep';
import { revokeContribution } from '../revoke';
import { expandSourceKeys } from '../source-keys';
import {
  ALIAS_CLIMB,
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  dirtyKeys,
  ledgerRows,
  resetLedger,
  rowStates,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
  totalsByUser,
} from './fixtures';

const THIRD_CLIMB = CLIMBS[2];
const THIRD_SETTER = SETTERS[2];

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await db
    .update(boardClimbs)
    .set({ isDraft: false, isListed: true, isHidden: false, hiddenAt: null, publishedAt: null })
    .where(inArray(boardClimbs.uuid, [...CLIMBS]));
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

/** Setting rows on every climb and rating rows on the third, all live. */
async function earnEverything() {
  await sendFirstTwoSetters();
  const tickUuid = await saveThirdSetterSend(5);
  await settleAndRun();
  const rows = await rowStates();
  expect(rows.every(([, , revoked]) => revoked === false)).toBe(true);
  return { tickUuid, rows, totals: await totalsByUser() };
}

/**
 * The rows the third climb's state decides: its setter's setting rows and the
 * sender's first send and ratings there. Participation is left out: its place
 * is the week's first tick, so whether it sits on this climb depends on the
 * weekday the test runs.
 */
async function thirdClimbRowStates() {
  return (await ledgerRows())
    .filter((row) => row.climbUuid === THIRD_CLIMB && row.kind !== 'climb_participation')
    .map((row) => [row.userId, row.kind, row.revoked, row.revokeReason]);
}

/** Every revoked/live state flipped to the given reason, row for row. */
function revokedAs(rows: Awaited<ReturnType<typeof thirdClimbRowStates>>, reason: string) {
  return rows.map(([userId, kind]) => [userId, kind, true, reason]);
}

function hideProposal(proposedValue: 'true' | 'false'): typeof climbProposals.$inferSelect {
  return {
    id: -1,
    uuid: `cp-hide-${proposedValue}`,
    climbUuid: THIRD_CLIMB,
    boardType: BOARD,
    angle: null,
    proposerId: SETTERS[0],
    type: 'hide',
    proposedValue,
    currentValue: proposedValue === 'true' ? 'false' : 'true',
    status: 'approved',
    reason: null,
    resolvedAt: new Date(),
    resolvedBy: null,
    createdAt: new Date(),
  };
}

const setterContext = (): ConnectionContext =>
  ({ connectionId: 'cp-setter', isAuthenticated: true, userId: THIRD_SETTER }) as ConnectionContext;

describe('contribution points replanned by non-tick writers', () => {
  it('revokes on a send made private and restores the same rows when it is shared again', async () => {
    const { tickUuid, totals } = await earnEverything();
    const before = await thirdClimbRowStates();

    await db.transaction((tx) => setContentPrivacy(tx, SENDER, 'tick', tickUuid, 'only_me', 0));
    expect(await dirtyKeys()).toEqual([`tick:${tickUuid}`]);
    await settleAndRun();
    expect(await thirdClimbRowStates()).toEqual(revokedAs(before, 'send_private'));
    expect(await dirtyKeys()).toEqual([]);

    await db.transaction((tx) => setContentPrivacy(tx, SENDER, 'tick', tickUuid, 'public', 0));
    const summary = await settleAndRun();
    expect(summary.inserted).toBe(0);
    expect(await thirdClimbRowStates()).toEqual(before);
    expect(await totalsByUser()).toEqual(totals);
  });

  it('revokes on a climb hidden by a proposal and restores when the hide is reverted', async () => {
    const { totals } = await earnEverything();
    const before = await thirdClimbRowStates();

    await db.transaction((tx) => applyProposalEffect(hideProposal('true'), tx));
    expect(await dirtyKeys()).toEqual([`climb-state:${BOARD}:${THIRD_CLIMB}`]);
    await settleAndRun();
    expect(await thirdClimbRowStates()).toEqual(revokedAs(before, 'climb_hidden'));

    await db.transaction((tx) => revertProposalEffect(hideProposal('true'), tx));
    const summary = await settleAndRun();
    expect(summary.inserted).toBe(0);
    expect(await thirdClimbRowStates()).toEqual(before);
    expect(await totalsByUser()).toEqual(totals);
  });

  it('revokes when the setter puts the climb back in drafts and restores on republish', async () => {
    await db
      .update(boardClimbs)
      .set({ publishedAt: new Date().toISOString(), angle: ANGLE })
      .where(and(eq(boardClimbs.boardType, BOARD), eq(boardClimbs.uuid, THIRD_CLIMB)));
    const { totals } = await earnEverything();
    const before = await thirdClimbRowStates();
    const edit = (isDraft: boolean) =>
      climbMutations.updateClimb(
        undefined,
        { input: { uuid: THIRD_CLIMB, boardType: BOARD, isDraft } },
        setterContext(),
      );

    await edit(true);
    expect(await dirtyKeys()).toEqual([`climb-state:${BOARD}:${THIRD_CLIMB}`]);
    await settleAndRun();
    expect(await thirdClimbRowStates()).toEqual(revokedAs(before, 'climb_draft'));

    await edit(false);
    await settleAndRun();
    expect(await thirdClimbRowStates()).toEqual(before);
    expect(await totalsByUser()).toEqual(totals);

    // An edit that leaves the draft state alone drops no key.
    await climbMutations.updateClimb(
      undefined,
      { input: { uuid: THIRD_CLIMB, boardType: BOARD, name: 'renamed' } },
      setterContext(),
    );
    expect(await dirtyKeys()).toEqual([]);
  });

  it('applies an admin veto, keeps it on a replay and ignores a second veto', async () => {
    await earnEverything();
    const veto = {
      userId: SETTERS[0],
      kind: 'setting_early',
      sourceId: `${BOARD}:${CLIMBS[0]}:${SENDER}`,
      reason: 'test veto',
      adminId: SETTERS[1],
    } as const;

    expect(await db.transaction((tx) => revokeContribution(tx, veto))).toBe(true);
    // Only the setter's buckets that held the row: the climb's sender ranks.
    expect(await dirtyKeys()).toEqual([setterClimbGroupKey(BOARD, CLIMBS[0])]);
    await settleAndRun();
    const vetoed = (await ledgerRows()).filter((row) => row.userId === SETTERS[0]);
    expect(vetoed.map((row) => [row.kind, row.revoked, row.revokeReason])).toEqual([
      ['setting_early', true, 'corrected'],
    ]);
    expect((await totalsByUser()).get(SETTERS[0])?.lifetime).toBe(0);
    // The sender keeps every row the vetoed one was ranked beside.
    expect((await ledgerRows()).filter((row) => row.userId === SENDER).every((row) => !row.revoked)).toBe(true);

    expect(await db.transaction((tx) => revokeContribution(tx, { ...veto, reason: 'again' }))).toBe(false);
    expect(await dirtyKeys()).toEqual([]);
    const [override] = await db.select().from(contributionOverrides);
    expect([override.reason, override.adminId]).toEqual(['test veto', SETTERS[1]]);
  });

  it('writes the keys of the earner’s buckets for a veto of each kind family', async () => {
    const vetoes = [
      { kind: 'climb_participation', sourceId: 'week:2026-W51' },
      { kind: 'climb_first_send', sourceId: `${BOARD}:${CLIMBS[1]}` },
      { kind: 'help_rating_grade', sourceId: `${BOARD}:${CLIMBS[2]}:${ANGLE}` },
      { kind: 'help_beta_first', sourceId: `${BOARD}:${CLIMBS[2]}:instagram:CpVeto1` },
      { kind: 'community_referral_activation', sourceId: 'cp-invitee' },
    ] as const;
    await db.transaction(async (tx) => {
      for (const { kind, sourceId } of vetoes) {
        await revokeContribution(tx, { userId: SENDER, kind, sourceId, reason: 'test veto', adminId: SETTERS[1] });
      }
    });

    expect(await dirtyKeys()).toEqual(
      [
        climberWeekGroupKey(SENDER, '2026-W51'),
        climberClimbGroupKey(SENDER, BOARD, CLIMBS[1]),
        raterClimbAngleGroupKey(SENDER, BOARD, CLIMBS[2], ANGLE),
        posterClimbGroupKey(BOARD, CLIMBS[2], SENDER),
        referralGroupKey('cp-invitee'),
      ].sort(),
    );
    await db.delete(contributionOverrides);
  });
});

describe('referral writers', () => {
  const INVITER = SETTERS[0];
  const ADMIN = SETTERS[1];
  const HOUR_MS = 60 * 60 * 1000;
  const signedUpAt = new Date(Date.now() - 2 * 24 * HOUR_MS);
  let dealId = '';

  /** What the sweep's activity read reports for the invitee. */
  function activityIs(activatedAt: Date | null) {
    vi.mocked(readReferralActivity).mockResolvedValue({ activatedAt, retainedAt: null, needsReview: false });
  }

  async function refreshAt(now: Date) {
    const [row] = await db.select().from(referrals).where(eq(referrals.userId, SENDER));
    await refreshClaim(row, now);
  }

  beforeEach(async () => {
    const [deal] = await db
      .insert(referralDeals)
      .values({
        userId: INVITER,
        instagram: 'cp_hooks',
        name: 'cphooks',
        startsAt: new Date(Date.now() - 30 * 24 * HOUR_MS),
        endsAt: new Date(Date.now() + 365 * 24 * HOUR_MS),
        currency: 'USD',
        budgetCents: 5000,
        rules: [{ id: randomUUID(), target: 'activation', threshold: 1, repeats: 1, amountCents: 5000 }],
      })
      .returning({ id: referralDeals.id });
    dealId = deal.id;
    await db
      .insert(referrals)
      .values({ userId: SENDER, referrerId: INVITER, signedUpAt, dealId, checkAfter: signedUpAt });
  });

  afterEach(async () => {
    for (const table of [referralReviews, referralBonuses, referrals, referralDeals]) {
      await db.delete(table);
    }
    await db.delete(referralAccounts).where(inArray(referralAccounts.userId, ALL_USERS));
    await db.delete(contributionDirty);
  });

  it('refreshClaim enqueues the invite on a presence flip, not on a moved timestamp', async () => {
    const now = new Date();
    activityIs(new Date(now.getTime() - HOUR_MS));
    await refreshAt(now);
    expect(await dirtyKeys()).toEqual([referralGroupKey(SENDER)]);
    await db.delete(contributionDirty);

    // Still activated, an hour earlier: the ledger reads only presence, so no key.
    activityIs(new Date(now.getTime() - 2 * HOUR_MS));
    await refreshAt(new Date(now.getTime() + HOUR_MS));
    const [row] = await db.select().from(referrals).where(eq(referrals.userId, SENDER));
    expect(row.activatedAt).toEqual(new Date(now.getTime() - 2 * HOUR_MS));
    expect(await dirtyKeys()).toEqual([]);

    activityIs(null);
    await refreshAt(new Date(now.getTime() + 2 * HOUR_MS));
    expect(await dirtyKeys()).toEqual([referralGroupKey(SENDER)]);
  });

  it('setExclusion enqueues the invite on a flip, and not on a repeat', async () => {
    const input = { dealId, userId: SENDER, excluded: true, reason: 'test' };
    expect(await setExclusion(ADMIN, input)).toBe(true);
    expect(await dirtyKeys()).toEqual([referralGroupKey(SENDER)]);
    await db.delete(contributionDirty);
    expect(await setExclusion(ADMIN, input)).toBe(false);
    expect(await dirtyKeys()).toEqual([]);
    expect(await setExclusion(ADMIN, { ...input, excluded: false })).toBe(true);
    expect(await dirtyKeys()).toEqual([referralGroupKey(SENDER)]);
  });
});

describe('source keys', () => {
  it('turns a climb-state key on an alias into its canonical climb’s paged key', async () => {
    await db
      .insert(boardClimbAliases)
      .values({ boardType: BOARD, aliasUuid: ALIAS_CLIMB, canonicalUuid: THIRD_CLIMB, source: 'backfill' });
    try {
      const expansion = await db.transaction((tx) =>
        expandSourceKeys(tx, [
          contributionClimbStateKey(BOARD, ALIAS_CLIMB),
          contributionClimbStateKey(BOARD, THIRD_CLIMB),
          contributionBetaKey(BOARD, ALIAS_CLIMB),
          'climber_week:someone:2026-W51',
        ]),
      );
      expect(expansion.climbStateKeys).toEqual([climbStateGroupKey(BOARD, THIRD_CLIMB)]);
      expect(expansion.changes).toEqual([{ type: 'beta', boardType: BOARD, canonicalClimbUuid: THIRD_CLIMB }]);
      expect(expansion.groupKeys).toEqual(['climber_week:someone:2026-W51']);
    } finally {
      await db.delete(boardClimbAliases).where(eq(boardClimbAliases.aliasUuid, ALIAS_CLIMB));
      await db.delete(contributionDirty);
    }
  });

  it('describes a tick whose audience changed as the same fact before and after', async () => {
    const { tickUuid } = await earnEverything();
    const expansion = await db.transaction((tx) => expandSourceKeys(tx, [contributionTickKey(tickUuid)]));
    expect(expansion.changes).toHaveLength(1);
    const [change] = expansion.changes;
    expect(change.type).toBe('tick');
    if (change.type === 'tick') {
      expect(change.before).toEqual(change.after);
      expect(change.after?.canonicalClimbUuid).toBe(THIRD_CLIMB);
      expect(change.setterId).toBe(THIRD_SETTER);
    }
  });
});
