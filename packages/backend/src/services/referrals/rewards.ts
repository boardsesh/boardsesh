import { and, eq } from 'drizzle-orm';
import { referralBonuses, referralDeals, referralReviews } from '@boardsesh/db/schema';
import type { ReferralCounts } from '@boardsesh/shared-schema/referrals';
import type { Tx } from './accounts';
import { getCounts } from './dashboard';
import { recordProgress } from './alerts';
import { eligibleOccurrences } from './logic';

type Deal = typeof referralDeals.$inferSelect;
export async function reviewThreshold(tx: Tx, bonus: typeof referralBonuses.$inferSelect, eligible: boolean) {
  if (!['pending', 'held'].includes(bonus.status)) {
    return;
  }
  if (!eligible && bonus.status === 'pending') {
    const reason = 'Below the qualifying threshold';
    await tx
      .update(referralBonuses)
      .set({ status: 'held', belowTarget: true, reason })
      .where(eq(referralBonuses.id, bonus.id));
    await tx.insert(referralReviews).values({ dealId: bonus.dealId, bonusId: bonus.id, action: 'held', reason });
  } else if (eligible && bonus.belowTarget) {
    await tx
      .update(referralBonuses)
      .set({ status: 'pending', belowTarget: false, reason: null })
      .where(eq(referralBonuses.id, bonus.id));
    await tx.insert(referralReviews).values({ dealId: bonus.dealId, bonusId: bonus.id, action: 'pending' });
  }
}

// A rule fixes both its unit price and finite set of occurrences when published.
// All writers hold the owner's account lock. The unique index also protects retries.
async function accrue(tx: Tx, deal: Deal, counts: ReferralCounts) {
  const previous = await tx.select().from(referralBonuses).where(eq(referralBonuses.dealId, deal.id));
  const paidOrReserved = new Set(previous.map((item) => item.ruleId + ':' + item.occurrence));
  const missing: (typeof referralBonuses.$inferInsert)[] = [];
  for (const rule of deal.rules) {
    const earned = eligibleOccurrences(rule, counts);
    for (let occurrence = 1; occurrence <= earned; occurrence++) {
      if (!paidOrReserved.has(rule.id + ':' + occurrence)) {
        missing.push({ dealId: deal.id, ruleId: rule.id, occurrence, amountCents: rule.amountCents });
      }
    }
    for (const bonus of previous.filter((item) => item.ruleId === rule.id)) {
      await reviewThreshold(tx, bonus, bonus.occurrence <= earned);
    }
  }
  const reserved = previous.reduce((sum, bonus) => sum + bonus.amountCents, 0);
  if (missing.reduce((sum, bonus) => sum + bonus.amountCents, reserved) > deal.budgetCents) {
    throw new Error('Invalid deal budget');
  }
  if (missing.length) {
    await tx.insert(referralBonuses).values(missing).onConflictDoNothing();
  }
}

/**
 * `options.contributors` reaches the totals count only (Community builder);
 * the deal's counts never carry it, so no cash rule can read the ledger.
 */
export async function reconcile(
  tx: Tx,
  userId: string,
  dealId?: string | null,
  options: { contributors?: boolean } = {},
) {
  const totals = await getCounts(tx, userId, undefined, options);
  const [deal] = dealId
    ? await tx
        .select()
        .from(referralDeals)
        .where(and(eq(referralDeals.id, dealId), eq(referralDeals.userId, userId)))
    : [];
  const dealCounts = deal ? await getCounts(tx, userId, deal.id) : null;
  if (deal && dealCounts) {
    await accrue(tx, deal, dealCounts);
  }
  await recordProgress(tx, userId, totals, deal && dealCounts ? { deal, counts: dealCounts } : null);
}
