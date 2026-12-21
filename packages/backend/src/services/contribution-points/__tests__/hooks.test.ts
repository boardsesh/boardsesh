/**
 * The non-tick writers that replan contribution points (#8409, plan 5.5),
 * through the real write paths on the real test Postgres: each change drops
 * its key in `contribution_dirty`, the worker revokes what stopped earning,
 * and undoing the change restores the same rows (never new ones).
 *
 * The sender has sent climbs by all three setters and rated the third, so
 * the third setter's climb holds setting rows and the sender holds rating rows.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { boardClimbs, climbProposals, contributionOverrides, users } from '@boardsesh/db/schema';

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

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { climbMutations } from '../../../graphql/resolvers/climbs/mutations';
import { applyProposalEffect, revertProposalEffect } from '../../../graphql/resolvers/social/proposals/effects';
import { setContentPrivacy } from '../../privacy';
import { revokeContribution, vetoReplanKeys } from '../revoke';
import {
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

/** The rows the third climb's state decides: its setter's setting rows and the sender's ratings. */
async function thirdClimbRowStates() {
  return (await rowStates()).filter(([userId]) => userId === THIRD_SETTER || userId === SENDER);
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
    const sourceId = `${BOARD}:${CLIMBS[0]}:${SENDER}`;
    const veto = {
      userId: SETTERS[0],
      kind: 'setting_send',
      sourceId,
      reason: 'test veto',
      adminId: SETTERS[1],
    } as const;

    expect(await db.transaction((tx) => revokeContribution(tx, veto))).toBe(true);
    expect(await dirtyKeys()).toEqual([`climb:${BOARD}:${CLIMBS[0]}`, `sender:${SENDER}`]);
    await settleAndRun();
    const vetoed = (await ledgerRows()).filter((row) => row.userId === SETTERS[0]);
    expect(vetoed.map((row) => [row.kind, row.revoked, row.revokeReason])).toEqual([
      ['setting_early', true, 'corrected'],
      ['setting_send', true, 'corrected'],
    ]);
    expect((await totalsByUser()).get(SETTERS[0])?.lifetime).toBe(0);

    expect(await db.transaction((tx) => revokeContribution(tx, { ...veto, reason: 'again' }))).toBe(false);
    expect(await dirtyKeys()).toEqual([]);
    const [override] = await db.select().from(contributionOverrides);
    expect([override.reason, override.adminId]).toEqual(['test veto', SETTERS[1]]);
  });
});

describe('vetoReplanKeys', () => {
  it('replans the group each kind’s planner reads the veto in', () => {
    expect(vetoReplanKeys('setting_star', `${BOARD}:c1:user-9`)).toEqual([`climb:${BOARD}:c1`, 'sender:user-9']);
    expect(vetoReplanKeys('help_first_beta', `${BOARD}:c1`)).toEqual([`beta:${BOARD}:c1`]);
    expect(vetoReplanKeys('help_rating_scarce', `${BOARD}:c1:${ANGLE}`)).toEqual([`climb-angle:${BOARD}:c1:${ANGLE}`]);
    expect(vetoReplanKeys('community_referral', 'user-7')).toEqual(['referral:user-7']);
    expect(vetoReplanKeys('setting_award', 'award:1')).toEqual([]);
    expect(vetoReplanKeys('help_rating', `${BOARD}:c1:not-an-angle`)).toEqual([]);
  });
});
