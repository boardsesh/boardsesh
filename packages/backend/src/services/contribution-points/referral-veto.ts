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
 * - Every change writes one `contribution_override_events` row per kind, in
 *   `revokeContribution` / `restoreContribution`.
 * - Writes run under `lockAccount(inviter)`, the lock every Codex referral
 *   write takes first, so a veto and a claim or exclusion of the same inviter
 *   queue behind each other.
 */
import { and, desc, eq, gte, inArray, isNull, lt, sql, sum } from 'drizzle-orm';
import { z } from 'zod';
import { contributionOverrideEvents, contributionOverrides, contributionPoints, referrals } from '@boardsesh/db/schema';
import { CONTRIBUTION_KIND_FAMILIES, utcMonth, utcMonthStart } from '@boardsesh/contribution-points';
import type { AdminReferralInvite, AdminReferralInviteEvent } from '@boardsesh/shared-schema/referrals';
import { db } from '../../db/client';
import { lockAccount, type Tx } from '../referrals/accounts';
import { restoreContribution, revokeContribution } from './revoke';

const REFERRAL_KINDS = CONTRIBUTION_KIND_FAMILIES.referral;
const REFERRAL_KIND_LIST = [...REFERRAL_KINDS];

const accountId = z.string().trim().min(1).max(255);
const reason = z.string().trim().min(1).max(500);
const inviteInput = z.object({ referredUserId: accountId, earnsPoints: z.boolean(), reason });
const cohortInput = z.object({
  inviterId: accountId,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a YYYY-MM month'),
  earnsPoints: z.boolean(),
  reason,
});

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
    return applyToInvites(tx, adminId, input.inviterId, referredIds, input.earnsPoints, input.reason);
  });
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
