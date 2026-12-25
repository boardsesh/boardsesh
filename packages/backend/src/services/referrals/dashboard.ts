import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { referralAccounts, referralBonuses, referralDeals, referrals } from '@boardsesh/db/schema';
import type { ReferralCounts, ReferralDashboard, ReferralDeal } from '@boardsesh/shared-schema/referrals';
import { db } from '../../db/client';
import { isContributionPointsShownTo } from '../contribution-points/read-flag';
import { countContributors } from '../contribution-points/referral-contributors';
import { ensureLink, lockAccount, type Reader } from './accounts';
import { visibleCounts } from './logic';

/** The referrals every count reads: those an admin has not excluded. */
export const countedReferral = eq(referrals.excluded, false);

export const counters = {
  signup: count(),
  activation: count(referrals.activatedAt),
  retention: count(referrals.retainedAt),
};

/**
 * `contributors` is filled only when the caller says the contributor ledger is
 * readable (`options.contributors`, the `contribution-points` flag); otherwise
 * null. Per-deal counts never carry it: cash rules can't target it.
 */
export async function getCounts(
  reader: Reader,
  userId: string,
  dealId?: string,
  options: { contributors?: boolean } = {},
): Promise<ReferralCounts> {
  const [totals] = await reader
    .select(counters)
    .from(referrals)
    .where(and(countedReferral, eq(referrals.referrerId, userId), dealId ? eq(referrals.dealId, dealId) : undefined));
  const contributors = dealId || !options.contributors ? null : await countContributors(reader, userId);
  return { ...totals, contributors };
}

export async function listDeals(reader: Reader, userId?: string): Promise<ReferralDeal[]> {
  const deals = await reader
    .select()
    .from(referralDeals)
    .where(userId ? eq(referralDeals.userId, userId) : undefined)
    .orderBy(desc(referralDeals.startsAt));
  if (!deals.length) {
    return [];
  }
  const ids = deals.map((deal) => deal.id);
  const stats = await reader
    .select({
      dealId: referrals.dealId,
      ...counters,
      needsReview: sql<number>`count(*) filter(where ${referrals.needsReview})`.mapWith(Number),
    })
    .from(referrals)
    .where(and(eq(referrals.excluded, false), inArray(referrals.dealId, ids)))
    .groupBy(referrals.dealId);
  const bonuses = await reader
    .select()
    .from(referralBonuses)
    .where(inArray(referralBonuses.dealId, ids))
    .orderBy(referralBonuses.ruleId, referralBonuses.occurrence);
  const byDeal = new Map(stats.map((row) => [row.dealId, row]));
  const grouped = new Map<string, ReferralDeal['bonuses']>();
  for (const bonus of bonuses) {
    const items = grouped.get(bonus.dealId) ?? [];
    items.push({ ...bonus, reference: userId ? null : bonus.reference, paidAt: bonus.paidAt?.toISOString() ?? null });
    grouped.set(bonus.dealId, items);
  }
  const now = new Date();
  return deals.map((deal) => {
    const totals = byDeal.get(deal.id);
    let status: ReferralDeal['status'] = 'active';
    if (deal.endedAt) {
      status = 'ended';
    } else if (now >= deal.endsAt) {
      status = 'expired';
    } else if (now < deal.startsAt) {
      status = 'scheduled';
    }
    return {
      id: deal.id,
      userId: deal.userId ?? '',
      instagram: deal.instagram,
      name: deal.name,
      startsAt: deal.startsAt.toISOString(),
      endsAt: (deal.endedAt ?? deal.endsAt).toISOString(),
      status,
      currency: deal.currency,
      budgetCents: deal.budgetCents,
      counts: {
        signup: totals?.signup ?? 0,
        activation: totals?.activation ?? 0,
        retention: totals?.retention ?? 0,
        contributors: null,
      },
      rules: deal.rules,
      bonuses: grouped.get(deal.id) ?? [],
      needsReview: userId ? 0 : (totals?.needsReview ?? 0),
    };
  });
}

export async function dashboard(userId: string): Promise<ReferralDashboard> {
  // Awaited before the transaction: the flag read can wait on PostHog, and
  // nothing may wait while the account row is locked (referral-integration.md 6.2).
  // Per person: during QA the service-wide answer is on for every climber.
  const contributorPoints = await isContributionPointsShownTo(userId);
  return db.transaction(async (tx) => {
    const profile = await lockAccount(tx, userId);
    const name = await ensureLink(tx, profile);
    const totals = await getCounts(tx, userId, undefined, { contributors: contributorPoints });
    return {
      name,
      username: profile.username,
      counts: visibleCounts(totals),
      contributorPoints,
      celebrations: profile.celebrations,
      reminders: profile.reminders,
      deals: await listDeals(tx, userId),
    };
  });
}

export async function setPreferences(userId: string, reminders: boolean, celebrations: boolean) {
  await db
    .insert(referralAccounts)
    .values({ userId, reminders, celebrations })
    .onConflictDoUpdate({ target: referralAccounts.userId, set: { reminders, celebrations } });
  return true;
}
