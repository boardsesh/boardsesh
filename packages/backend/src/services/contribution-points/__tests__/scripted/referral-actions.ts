/**
 * The invite steps of the equivalence scripts (`referral-integration.md`
 * 11.2), each through the write path that makes it in production where one
 * exists:
 *
 * - `invite`: a `referrals` row signed up now (server time), personal or
 *   under a creator deal. A claim enqueues nothing, because a new invitee is
 *   not activated and takes no position, so a plain insert is the same.
 * - `activate` / `retain`: Codex's activity sweep setting or clearing
 *   `activated_at` / `retained_at`, as `refreshClaim` does: under the
 *   inviter's account lock, with its `referral:` key. `refreshClaim` itself
 *   reads activity from ticks, which a script cannot pin.
 * - `dealExclusion`: the admin `setExclusion` on a deal invite.
 * - `vetoInvite`: an admin veto of both invite kinds (`revokeContribution`).
 *   `restoreInvite` deletes the vetoes and enqueues the same key, the stand-in
 *   for `restoreContribution` until the admin service lands (section 10).
 * - `initCutoff`: `referral-cutoff init`; `advanceCutoff`: the hourly step.
 *   Every worker run also starts with the hourly step.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { contributionOverrides, referralDeals, referrals } from '@boardsesh/db/schema';
import { CONTRIBUTION_KIND_FAMILIES, referralGroupKey } from '@boardsesh/contribution-points';
import { db } from '../../../../db/client';
import { lockAccount } from '../../../referrals/accounts';
import { setExclusion } from '../../../referrals/admin';
import { enqueueContributionReplan } from '../../enqueue';
import { advanceReferralCutoff, initReferralCutoff } from '../../referral-cutoff';
import { revokeContribution } from '../../revoke';
import { EQ_ADMIN } from '../harness';

export type ReferralStep =
  | { kind: 'invite'; inviteeId: string; inviterId: string; deal?: boolean }
  | { kind: 'activate'; inviteeId: string; activated: boolean }
  | { kind: 'retain'; inviteeId: string; retained: boolean }
  | { kind: 'dealExclusion'; inviteeId: string; excluded: boolean }
  | { kind: 'vetoInvite'; inviteeId: string }
  | { kind: 'restoreInvite'; inviteeId: string }
  | { kind: 'initCutoff' }
  | { kind: 'advanceCutoff' };

const REFERRAL_KINDS = [...CONTRIBUTION_KIND_FAMILIES.referral];

async function referralOf(inviteeId: string) {
  const [row] = await db.select().from(referrals).where(eq(referrals.userId, inviteeId));
  if (!row) {
    throw new Error(`No referral for ${inviteeId}`);
  }
  return row;
}

/** The inviter's open deal, created on first use: one activation rule, so a bonus can wait in review. */
async function dealOf(inviterId: string): Promise<string> {
  const [existing] = await db
    .select({ id: referralDeals.id })
    .from(referralDeals)
    .where(eq(referralDeals.userId, inviterId));
  if (existing) {
    return existing.id;
  }
  const now = Date.now();
  const [deal] = await db
    .insert(referralDeals)
    .values({
      userId: inviterId,
      instagram: `eq_${inviterId.replace(/[^a-z0-9]/g, '')}`,
      name: `eq${inviterId.replace(/[^a-z0-9]/g, '')}`.slice(0, 32),
      startsAt: new Date(now - 24 * 60 * 60 * 1000),
      endsAt: new Date(now + 365 * 24 * 60 * 60 * 1000),
      currency: 'USD',
      budgetCents: 5000,
      rules: [{ id: randomUUID(), target: 'activation', threshold: 1, repeats: 1, amountCents: 5000 }],
    })
    .returning({ id: referralDeals.id });
  return deal.id;
}

/** `refreshClaim`'s write: under the inviter's lock, then the invite's replan key. */
async function writeSignal(inviteeId: string, set: Partial<typeof referrals.$inferInsert>): Promise<void> {
  const referral = await referralOf(inviteeId);
  await db.transaction(async (tx) => {
    await lockAccount(tx, referral.referrerId);
    await tx.update(referrals).set(set).where(eq(referrals.userId, inviteeId));
    await enqueueContributionReplan(tx, referralGroupKey(inviteeId), 'referral_signal');
  });
}

export async function performReferralStep(step: ReferralStep): Promise<void> {
  switch (step.kind) {
    case 'invite': {
      const dealId = step.deal ? await dealOf(step.inviterId) : null;
      await db.insert(referrals).values({
        userId: step.inviteeId,
        referrerId: step.inviterId,
        signedUpAt: new Date(),
        dealId,
        checkAfter: null,
      });
      return;
    }
    case 'activate':
      await writeSignal(step.inviteeId, { activatedAt: step.activated ? new Date() : null });
      return;
    case 'retain':
      await writeSignal(step.inviteeId, { retainedAt: step.retained ? new Date() : null });
      return;
    case 'dealExclusion': {
      const referral = await referralOf(step.inviteeId);
      if (!referral.dealId) {
        throw new Error(`${step.inviteeId} is not a deal invite`);
      }
      const input = { dealId: referral.dealId, userId: step.inviteeId, excluded: step.excluded, reason: 'eq' };
      await setExclusion(EQ_ADMIN, input);
      return;
    }
    case 'vetoInvite': {
      const referral = await referralOf(step.inviteeId);
      await db.transaction(async (tx) => {
        for (const kind of REFERRAL_KINDS) {
          const revocation = { userId: referral.referrerId, kind, sourceId: step.inviteeId };
          await revokeContribution(tx, { ...revocation, reason: 'equivalence script', adminId: EQ_ADMIN });
        }
      });
      return;
    }
    case 'restoreInvite': {
      const referral = await referralOf(step.inviteeId);
      await db.transaction(async (tx) => {
        await tx
          .delete(contributionOverrides)
          .where(
            and(
              eq(contributionOverrides.userId, referral.referrerId),
              eq(contributionOverrides.sourceId, step.inviteeId),
              inArray(contributionOverrides.kind, REFERRAL_KINDS),
            ),
          );
        await enqueueContributionReplan(tx, referralGroupKey(step.inviteeId), 'admin_restore');
      });
      return;
    }
    case 'initCutoff':
      await initReferralCutoff(db);
      return;
    case 'advanceCutoff':
      await advanceReferralCutoff(db);
      return;
  }
}
