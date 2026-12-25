/**
 * The admin invite veto (`referral-integration.md` 10, #8409 PR 8): take an
 * invite's contributor points away, or give them back, without touching cash.
 *
 * - Points only. Personal and deal invites alike. `setExclusion` stays the one
 *   fraud path that removes both cash and points; this never writes
 *   `referrals.excluded` or any cash table, and never reads `referral_deals` or
 *   `referral_bonuses` (`dealAttributed` is `referrals.deal_id IS NOT NULL`).
 * - A veto covers both referral kinds of one invite, keyed (inviter, kind,
 *   referred id). The activation veto drops the invitee from the cohort
 *   ranking, so later invitees move up; the worker replans from the
 *   `referral:<referred id>` key `vetoReplanKeys` gives.
 * - A veto can exist before the ledger row does (runbook step 3), so the first
 *   credit pass never writes a pre-vetoed invite.
 * - A per-invite veto can't name an invite that does not exist yet. A month
 *   veto therefore also writes a lasting block on the month, and
 *   `setReferralInviterPoints` one on every invite of the inviter
 *   (`referral-blocks.ts` in the package). The planner treats a block as a
 *   veto of every matching invite, now and later, so an invite added to a
 *   vetoed month after the veto never takes a freed position.
 * - Every change writes one `contribution_override_events` row per kind, in
 *   `revokeContribution` / `restoreContribution`.
 * - Writes run under `lockAccount(inviter)`, the lock every Codex referral
 *   write takes first, so a veto and a claim or exclusion of the same inviter
 *   queue behind each other.
 */
import { and, desc, eq, gte, inArray, isNull, lt, sql, sum } from 'drizzle-orm';
import { z } from 'zod';
import { contributionOverrideEvents, contributionOverrides, contributionPoints, referrals } from '@boardsesh/db/schema';
import {
  CONTRIBUTION_KIND_FAMILIES,
  parseReferralBlock,
  REFERRAL_INVITER_BLOCK_SOURCE_ID,
  referralCohortBlockSourceId,
  referralCohortGroupKey,
  utcMonth,
  utcMonthStart,
} from '@boardsesh/contribution-points';
import type {
  AdminReferralInvite,
  AdminReferralInviteBlocks,
  AdminReferralInviteEvent,
} from '@boardsesh/shared-schema/referrals';
import { db } from '../../db/client';
import { lockAccount, type Tx } from '../referrals/accounts';
import { enqueueContributionReplan } from './enqueue';
import { unique } from './fact-reader';
import { restoreContribution, revokeContribution, type ContributionRevocation } from './revoke';

const REFERRAL_KINDS = CONTRIBUTION_KIND_FAMILIES.referral;
const REFERRAL_KIND_LIST = [...REFERRAL_KINDS];
/** Blocks are filed under the activation kind: an invite without activation takes no position. */
const BLOCK_KIND = 'community_referral_activation';

const accountId = z.string().trim().min(1).max(255);
const reason = z.string().trim().min(1).max(500);
const inviteInput = z.object({ referredUserId: accountId, earnsPoints: z.boolean(), reason });
const cohortInput = z.object({
  inviterId: accountId,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a YYYY-MM month'),
  earnsPoints: z.boolean(),
  reason,
});
const inviterInput = z.object({ inviterId: accountId, earnsPoints: z.boolean(), reason });

/** All of an inviter's invites, personal and deal, oldest first, with the ledger state an admin needs. */
export async function listInvites(inviterId: string): Promise<AdminReferralInvite[]> {
  const inviter = accountId.parse(inviterId);
  const [rows, vetoes, points] = await Promise.all([
    db
      .select({
        referredUserId: referrals.userId,
        signedUpAt: referrals.signedUpAt,
        dealAttributed: sql<boolean>`${referrals.dealId} IS NOT NULL`,
        activated: sql<boolean>`${referrals.activatedAt} IS NOT NULL`,
        retained: sql<boolean>`${referrals.retainedAt} IS NOT NULL`,
        needsReview: referrals.needsReview,
        excluded: referrals.excluded,
      })
      .from(referrals)
      .where(eq(referrals.referrerId, inviter))
      .orderBy(referrals.signedUpAt, referrals.userId),
    db
      .selectDistinct({ sourceId: contributionOverrides.sourceId })
      .from(contributionOverrides)
      .where(and(eq(contributionOverrides.userId, inviter), inArray(contributionOverrides.kind, REFERRAL_KIND_LIST))),
    db
      .select({ sourceId: contributionPoints.sourceId, points: sum(contributionPoints.points).mapWith(Number) })
      .from(contributionPoints)
      .where(
        and(
          eq(contributionPoints.userId, inviter),
          inArray(contributionPoints.kind, REFERRAL_KIND_LIST),
          isNull(contributionPoints.revokedAt),
        ),
      )
      .groupBy(contributionPoints.sourceId),
  ]);
  const vetoed = new Set(vetoes.map((veto) => veto.sourceId));
  const livePoints = new Map(points.map((row) => [row.sourceId, row.points]));
  return rows.map((row) => ({
    ...row,
    signedUpAt: row.signedUpAt.toISOString(),
    cohortMonth: utcMonth(row.signedUpAt),
    vetoed: vetoed.has(row.referredUserId),
    livePoints: livePoints.get(row.referredUserId) ?? 0,
  }));
}

/**
 * Veto both referral kinds of the invites in the caller's transaction, or lift
 * their vetoes. Returns how many invites changed (any kind).
 */
async function applyToInvites(
  tx: Tx,
  adminId: string,
  inviterId: string,
  referredIds: readonly string[],
  earnsPoints: boolean,
  why: string,
): Promise<number> {
  let changed = 0;
  for (const sourceId of referredIds) {
    let inviteChanged = false;
    for (const kind of REFERRAL_KINDS) {
      const revocation = { userId: inviterId, kind, sourceId, reason: why, adminId };
      const moved = earnsPoints ? await restoreContribution(tx, revocation) : await revokeContribution(tx, revocation);
      inviteChanged ||= moved;
    }
    changed += inviteChanged ? 1 : 0;
  }
  return changed;
}

/**
 * Veto (earnsPoints=false) or restore (true) both referral kinds of one invite,
 * personal or deal. Idempotent: returns false when nothing changed.
 */
export async function setReferralInvitePoints(adminId: string, raw: unknown): Promise<boolean> {
  const input = inviteInput.parse(raw);
  return db.transaction(async (tx) => {
    const inviterOf = async (lock: boolean) => {
      const query = tx
        .select({ referrerId: referrals.referrerId })
        .from(referrals)
        .where(eq(referrals.userId, input.referredUserId));
      const [row] = lock ? await query.for('key share') : await query;
      return row?.referrerId;
    };
    const inviterId = await inviterOf(false);
    if (!inviterId) {
      throw new Error('Unknown invite');
    }
    await lockAccount(tx, inviterId);
    // Hold the invite until commit: a deleted invitee's closure must see this veto to anonymise it.
    if ((await inviterOf(true)) !== inviterId) {
      throw new Error('Unknown invite');
    }
    const changed = await applyToInvites(
      tx,
      adminId,
      inviterId,
      [input.referredUserId],
      input.earnsPoints,
      input.reason,
    );
    return changed > 0;
  });
}

/**
 * The same for every invite of one inviter's signup-month cohort (UTC), in one
 * transaction under one `lockAccount(inviter)`. For sybil farms (decision 6).
 * Returns the number of invites changed.
 */
export async function setReferralCohortPoints(adminId: string, raw: unknown): Promise<number> {
  const input = cohortInput.parse(raw);
  const start = utcMonthStart(input.month);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return db.transaction(async (tx) => {
    // Lock first, so no invite of the cohort is claimed or moved between the read and the writes.
    await lockAccount(tx, input.inviterId);
    const cohort = await tx
      .select({ referredUserId: referrals.userId })
      .from(referrals)
      .where(
        and(eq(referrals.referrerId, input.inviterId), gte(referrals.signedUpAt, start), lt(referrals.signedUpAt, end)),
      )
      .orderBy(referrals.signedUpAt, referrals.userId)
      // Held until commit, as for one invite: a deleted invitee's closure must see the veto.
      .for('key share');
    const referredIds = cohort.map((row) => row.referredUserId);
    const changed = await applyToInvites(tx, adminId, input.inviterId, referredIds, input.earnsPoints, input.reason);
    // The lasting block covers invites that join the month later; its replan key is the cohort.
    await toggleBlock(tx, input.earnsPoints, {
      userId: input.inviterId,
      kind: BLOCK_KIND,
      sourceId: referralCohortBlockSourceId(input.month),
      reason: input.reason,
      adminId,
    });
    return changed;
  });
}

function toggleBlock(tx: Tx, earnsPoints: boolean, block: ContributionRevocation): Promise<boolean> {
  return earnsPoints ? restoreContribution(tx, block) : revokeContribution(tx, block);
}

/** Every cohort of the inviter: the months of its `referrals` rows and of its referral ledger rows. */
async function inviterCohortKeys(tx: Tx, inviterId: string): Promise<string[]> {
  const [invites, ledger] = await Promise.all([
    tx.select({ signedUpAt: referrals.signedUpAt }).from(referrals).where(eq(referrals.referrerId, inviterId)),
    tx
      .selectDistinct({ bucket: contributionPoints.bucket })
      .from(contributionPoints)
      .where(and(eq(contributionPoints.userId, inviterId), inArray(contributionPoints.kind, REFERRAL_KIND_LIST))),
  ]);
  const months = unique([...invites.map((row) => utcMonth(row.signedUpAt)), ...ledger.map((row) => row.bucket)]);
  return months.map((month) => referralCohortGroupKey(inviterId, month));
}

/**
 * Stop (earnsPoints=false) or resume (true) the contributor points of every
 * invite one account has made or makes later, in one transaction under
 * `lockAccount(inviter)`. Writes or lifts the inviter-wide block, its audit
 * row, and a replan key for each of the inviter's cohorts. Per-invite and
 * month vetoes stay as they are. Cash is untouched. Returns false when
 * nothing changed.
 */
export async function setReferralInviterPoints(adminId: string, raw: unknown): Promise<boolean> {
  const input = inviterInput.parse(raw);
  return db.transaction(async (tx) => {
    await lockAccount(tx, input.inviterId);
    const changed = await toggleBlock(tx, input.earnsPoints, {
      userId: input.inviterId,
      kind: BLOCK_KIND,
      sourceId: REFERRAL_INVITER_BLOCK_SOURCE_ID,
      reason: input.reason,
      adminId,
    });
    if (changed) {
      const reasonKey = input.earnsPoints ? 'admin_restore' : 'admin_veto';
      await enqueueContributionReplan(tx, await inviterCohortKeys(tx, input.inviterId), reasonKey);
    }
    return changed;
  });
}

/** The lasting blocks in force on one inviter: every invite, and whole signup months (newest first). */
export async function listInviteBlocks(inviterId: string): Promise<AdminReferralInviteBlocks> {
  const inviter = accountId.parse(inviterId);
  const rows = await db
    .select({ sourceId: contributionOverrides.sourceId })
    .from(contributionOverrides)
    .where(and(eq(contributionOverrides.userId, inviter), eq(contributionOverrides.kind, BLOCK_KIND)));
  const blocks = rows.flatMap((row) => {
    const block = parseReferralBlock(row.sourceId);
    return block ? [block] : [];
  });
  return {
    allInvites: blocks.some((block) => block.type === 'inviter'),
    months: blocks
      .flatMap((block) => (block.type === 'cohort' ? [block.month] : []))
      .sort((left, right) => right.localeCompare(left)),
  };
}

/** The append-only audit of one invite (both kinds, any inviter), newest first. */
export async function listInviteEvents(referredUserId: string): Promise<AdminReferralInviteEvent[]> {
  const sourceId = accountId.parse(referredUserId);
  const rows = await db
    .select({
      kind: contributionOverrideEvents.kind,
      action: contributionOverrideEvents.action,
      reason: contributionOverrideEvents.reason,
      adminId: contributionOverrideEvents.adminId,
      createdAt: contributionOverrideEvents.createdAt,
      id: contributionOverrideEvents.id,
    })
    .from(contributionOverrideEvents)
    .where(
      and(
        eq(contributionOverrideEvents.sourceId, sourceId),
        inArray(contributionOverrideEvents.kind, REFERRAL_KIND_LIST),
      ),
    )
    .orderBy(desc(contributionOverrideEvents.createdAt), desc(contributionOverrideEvents.id));
  return rows.map(({ id: _id, createdAt, ...row }) => ({ ...row, createdAt: createdAt.toISOString() }));
}
