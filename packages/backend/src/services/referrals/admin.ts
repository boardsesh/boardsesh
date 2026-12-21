import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  referralAccounts,
  referralDeals,
  referralBonuses,
  referralReviews,
  referrals,
  users,
  userProfiles,
} from '@boardsesh/db/schema';
import { referralGroupKey } from '@boardsesh/contribution-points';
import { db } from '../../db/client';
import { isContributionPointsReadEnabledNow } from '../contribution-points/read-flag';
import { enqueueContributionReplan } from '../contribution-points/enqueue';
import { ensureLink, lockAccount, reserve } from './accounts';
import { getCounts } from './dashboard';
import { anniversary, dealInput, reviewInput, canReview, eligibleOccurrences } from './logic';
import { reconcile, reviewThreshold } from './rewards';

export function lookupAccount(query: string) {
  const exact = z.string().trim().min(1).max(320).parse(query);
  return db
    .select({
      userId: users.id,
      email: users.email,
      displayName: userProfiles.displayName,
      name: referralAccounts.username,
    })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .leftJoin(referralAccounts, eq(referralAccounts.userId, users.id))
    .where(or(eq(users.id, exact), sql`lower(${users.email}) = lower(${exact})`))
    .limit(20);
}

export async function createDeal(adminId: string, input: unknown, now = new Date()) {
  const {
    userId,
    instagram,
    shortName,
    applePageId,
    rules,
    currency,
    budgetCents,
    startsAt: requested,
  } = dealInput.parse(input);
  if (requested.toISOString().slice(0, 10) < now.toISOString().slice(0, 10)) {
    throw new Error('Choose today or a future date');
  }
  return db.transaction(async (tx) => {
    const profile = await lockAccount(tx, userId);
    // Two admins must not book the same Instagram account for overlapping deals.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${instagram}, 1238924))`);
    if (applePageId) {
      // A reviewed App Store product page always opens the same invitation.
      // Even after expiry, only the original owner may reuse it.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${applePageId.toLowerCase()}, 1238925))`);
      const [other] = await tx
        .select({ id: referralDeals.id })
        .from(referralDeals)
        .where(and(eq(referralDeals.applePageId, applePageId), sql`${referralDeals.userId} is distinct from ${userId}`))
        .limit(1);
      if (other) {
        throw new Error('App Store page belongs to another account');
      }
    }
    const startsAt = requested > now ? requested : now;
    const endsAt = anniversary(startsAt);
    const [overlap] = await tx
      .select({ id: referralDeals.id })
      .from(referralDeals)
      .where(
        and(
          or(eq(referralDeals.userId, userId), eq(referralDeals.instagram, instagram)),
          lt(referralDeals.startsAt, endsAt),
          gt(referralDeals.endsAt, startsAt),
          or(isNull(referralDeals.endedAt), gt(referralDeals.endedAt, startsAt)),
        ),
      )
      .limit(1);
    if (overlap) {
      throw new Error('Overlapping affiliate deal');
    }
    if (shortName) {
      if (!(await reserve(tx, userId, shortName))) {
        throw new Error('Name unavailable');
      }
      await tx.update(referralAccounts).set({ shortName }).where(eq(referralAccounts.userId, userId));
    }
    const name = shortName ?? (await ensureLink(tx, profile));
    const [deal] = await tx
      .insert(referralDeals)
      .values({
        userId,
        instagram,
        name,
        applePageId,
        startsAt,
        endsAt,
        currency,
        budgetCents,
        rules: rules.map((item) => ({ ...item, id: randomUUID() })),
      })
      .returning();
    await tx.insert(referralReviews).values({ adminId, dealId: deal.id, action: 'created' });
    return deal.id;
  });
}

export async function endDeal(adminId: string, id: string, now = new Date()) {
  const [deal] = await db
    .select()
    .from(referralDeals)
    .where(eq(referralDeals.id, z.uuid().parse(id)));
  if (!deal?.userId) {
    throw new Error('Unknown deal');
  }
  const owner = deal.userId;
  return db.transaction(async (tx) => {
    await lockAccount(tx, owner);
    const [changed] = await tx
      .update(referralDeals)
      .set({ endedAt: now })
      .where(and(eq(referralDeals.id, id), gt(referralDeals.endsAt, now), isNull(referralDeals.endedAt)))
      .returning();
    if (changed) {
      await tx.insert(referralReviews).values({ adminId, dealId: id, action: 'ended' });
    }
    return Boolean(changed);
  });
}

export async function reviewBonus(adminId: string, input: unknown, now = new Date()) {
  const { bonusId, status, reason, paidAt, reference } = reviewInput.parse(input);
  const [deal] = await db
    .select({
      id: referralDeals.id,
      owner: referralDeals.userId,
      rules: referralDeals.rules,
      startsAt: referralDeals.startsAt,
    })
    .from(referralDeals)
    .innerJoin(referralBonuses, eq(referralBonuses.dealId, referralDeals.id))
    .where(eq(referralBonuses.id, bonusId));
  if (!deal || (!deal.owner && status !== 'paid')) {
    throw new Error('Unknown bonus');
  }
  const owner = deal.owner;
  return db.transaction(async (tx) => {
    if (owner) {
      await lockAccount(tx, owner);
    }
    const [bonus] = await tx.select().from(referralBonuses).where(eq(referralBonuses.id, bonusId)).for('update');
    if (status === 'paid' && bonus.status === 'paid') {
      return bonus.reference === reference && Number(paidAt) === Number(bonus.paidAt);
    }
    if (!canReview(bonus.status, status)) {
      throw new Error('Invalid review transition');
    }
    if (status === 'approved' && owner) {
      const rule = deal.rules.find((item) => item.id === bonus.ruleId);
      if (!rule || rule.amountCents !== bonus.amountCents) {
        throw new Error('Unknown rule');
      }
      if (eligibleOccurrences(rule, await getCounts(tx, owner, deal.id)) < bonus.occurrence) {
        await reviewThreshold(tx, bonus, false);
        return false;
      }
    }
    if (
      status === 'paid' &&
      (!paidAt || paidAt > now || paidAt.toISOString().slice(0, 10) < deal.startsAt.toISOString().slice(0, 10))
    ) {
      throw new Error('Invalid payment date');
    }
    await tx
      .update(referralBonuses)
      .set({ status, belowTarget: false, reason: reason ?? null, ...(status === 'paid' ? { paidAt, reference } : {}) })
      .where(eq(referralBonuses.id, bonusId));
    await tx.insert(referralReviews).values({ adminId, bonusId, dealId: deal.id, action: status, reason });
    return true;
  });
}

export async function claims(dealId: string) {
  const rows = await db
    .select()
    .from(referrals)
    .where(eq(referrals.dealId, z.uuid().parse(dealId)))
    .orderBy(referrals.signedUpAt);
  return rows.map((row) => ({
    userId: row.userId,
    signedUpAt: row.signedUpAt.toISOString(),
    activatedAt: row.activatedAt?.toISOString() ?? null,
    retainedAt: row.retainedAt?.toISOString() ?? null,
    needsReview: row.needsReview,
    excluded: row.excluded,
  }));
}

export async function setExclusion(adminId: string, raw: unknown) {
  const { dealId, userId, excluded, reason } = z
    .object({
      dealId: z.uuid(),
      userId: z.string().min(1).max(255),
      excluded: z.boolean(),
      reason: z.string().trim().min(1).max(500),
    })
    .parse(raw);
  return db.transaction(async (tx) => {
    const [deal] = await tx.select().from(referralDeals).where(eq(referralDeals.id, dealId));
    if (!deal?.userId) {
      throw new Error('Unknown deal');
    }
    await lockAccount(tx, deal.userId);
    const [changed] = await tx
      .update(referrals)
      .set({ excluded, checkAfter: new Date() })
      .where(and(eq(referrals.dealId, dealId), eq(referrals.userId, userId), eq(referrals.excluded, !excluded)))
      .returning();
    if (!changed) {
      return false;
    }
    await tx
      .insert(referralReviews)
      .values({ adminId, dealId, referredUserId: userId, action: excluded ? 'excluded' : 'restored', reason });
    await reconcile(tx, deal.userId, dealId, { contributors: isContributionPointsReadEnabledNow() });
    // An exclusion takes the invite's contributor points too; a restore gives them back (#8409).
    await enqueueContributionReplan(tx, referralGroupKey(userId), 'referral_excluded');
    return true;
  });
}
