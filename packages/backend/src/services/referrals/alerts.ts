import { and, eq, inArray, gt, isNotNull, or, count } from 'drizzle-orm';
import {
  referrals,
  referralAccounts,
  referralAlerts,
  referralProgress,
  referralDeals,
  referralBonuses,
  type ReferralAlertItem,
} from '@boardsesh/db/schema';
import {
  referralAchievements,
  type ReferralCountTarget,
  type ReferralCounts,
} from '@boardsesh/shared-schema/referrals';
import { db } from '../../db/client';
import type { Reader, Tx } from './accounts';
import { getCounts } from './dashboard';
import { day, progressStage, visibleCounts } from './logic';

type Deal = typeof referralDeals.$inferSelect;
type Goal = Omit<ReferralAlertItem, 'stage'>;
type AlertKind = 'half' | 'near' | 'reached' | 'pending' | 'multiple' | 'multiplePending';
type Message = { kind: AlertKind; remaining: number; target: ReferralCountTarget };

function goals(deal?: Deal): Goal[] {
  if (!deal) {
    return referralAchievements.map(({ key, target, threshold }) => ({
      key,
      target,
      threshold,
      groupSize: threshold,
      dealId: null,
    }));
  }
  return deal.rules.flatMap((rule) =>
    Array.from({ length: rule.repeats }, (_, index) => ({
      key: rule.id + ':' + (index + 1),
      target: rule.target,
      threshold: rule.threshold * (index + 1),
      groupSize: rule.threshold,
      dealId: deal.id,
    })),
  );
}

export function nextAlerts(
  stages: Record<string, number>,
  counts: ReferralCounts,
  deal?: Deal,
  targets?: readonly ReferralCountTarget[],
) {
  const items: ReferralAlertItem[] = [];
  for (const goal of goals(deal)) {
    if (targets && !targets.includes(goal.target)) {
      continue;
    }
    const current = counts[goal.target];
    if (current === null) {
      continue;
    }
    const stage = progressStage(current, goal.threshold, goal.groupSize);
    if (stage === 0 || stage <= (stages[goal.key] ?? 0)) {
      continue;
    }
    stages[goal.key] = stage;
    items.push({ ...goal, stage });
  }
  return items;
}

// The claim/qualification holds the account row lock until this outbox entry commits.
// Advancing the mark even when muted prevents old wins being sent on a later opt-in.
// `silent` advances the marks and queues no alert: the contributor ledger's historic
// credit (a rebuild, or invites credited long after they were earned) must not burst.
// `targets` limits the personal goals evaluated (the worker's silent Community builder pass).
export async function recordProgress(
  tx: Tx,
  userId: string,
  totals: ReferralCounts,
  paid: { deal: Deal; counts: ReferralCounts } | null,
  options: { silent?: boolean; targets?: readonly ReferralCountTarget[] } = {},
) {
  const [profile] = await tx.select().from(referralAccounts).where(eq(referralAccounts.userId, userId));
  const [previous] = await tx.select().from(referralProgress).where(eq(referralProgress.userId, userId));
  const stages = previous?.stages ?? {};
  const changed = nextAlerts(stages, visibleCounts(totals), undefined, options.targets);
  if (paid) {
    changed.push(...nextAlerts(stages, paid.counts, paid.deal));
  }
  if (!changed.length) {
    return;
  }
  await tx
    .insert(referralProgress)
    .values({ userId, stages })
    .onConflictDoUpdate({ target: referralProgress.userId, set: { stages } });
  if (options.silent) {
    return;
  }
  const items = changed.filter((item) => (item.stage === 100 ? profile.celebrations : profile.reminders));
  if (items.length) {
    await tx.insert(referralAlerts).values({ userId, items });
  }
}

/**
 * The most each target can still reach once a deal has closed, so a reminder never
 * promises a bonus that is out of reach. Open deals and personal goals report 0 and
 * are never capped here. `contributors` is never a deal target, so it stays 0.
 */
export async function reachableCounts(
  executor: Reader,
  deal: Deal | undefined,
  closed: boolean,
): Promise<Record<ReferralCountTarget, number>> {
  const reachable = { signup: 0, activation: 0, retention: 0, contributors: 0 };
  if (!deal || !closed) {
    return reachable;
  }
  const canActivate = or(isNotNull(referrals.activatedAt), gt(referrals.signedUpAt, new Date(Date.now() - 7 * day)));
  const canReturn = or(isNotNull(referrals.retainedAt), gt(referrals.signedUpAt, new Date(Date.now() - 28 * day)));
  const eligible = and(eq(referrals.dealId, deal.id), eq(referrals.excluded, false), canActivate);
  const [potential] = await executor.select({ total: count() }).from(referrals).where(eligible);
  const [returning] = await executor.select({ total: count() }).from(referrals).where(and(eligible, canReturn));
  return { ...reachable, activation: potential.total, retention: returning.total };
}

/**
 * Recheck one alert against live counts. `options.contributors` says whether
 * the contributor ledger is readable (the `contribution-points` flag, read by
 * the caller): without it `contributors` is null and every Community builder
 * item drops, so delivery must pass it (`referral-integration.md` 6.2).
 */
export async function getReferralAlert(
  eventId: string,
  recipientId: string,
  executor: Reader = db,
  options: { contributors?: boolean } = {},
): Promise<Message | null> {
  const [event] = await executor
    .select({
      items: referralAlerts.items,
      created: referralAlerts.createdAt,
      reminders: referralAccounts.reminders,
      celebrations: referralAccounts.celebrations,
    })
    .from(referralAlerts)
    .innerJoin(referralAccounts, eq(referralAccounts.userId, referralAlerts.userId))
    .where(and(eq(referralAlerts.id, eventId), eq(referralAlerts.userId, recipientId)));
  if (!event || Date.now() - event.created.getTime() > day) {
    return null;
  }
  const counts = visibleCounts(await getCounts(executor, recipientId, undefined, options));
  const dealId = event.items.find((item) => item.dealId)?.dealId;
  const [deal] = dealId
    ? await executor
        .select()
        .from(referralDeals)
        .where(and(eq(referralDeals.id, dealId), eq(referralDeals.userId, recipientId)))
    : [];
  const paid = deal ? await getCounts(executor, recipientId, deal.id) : null;
  const pending = deal
    ? await executor
        .select()
        .from(referralBonuses)
        .where(and(eq(referralBonuses.dealId, deal.id), inArray(referralBonuses.status, ['pending'])))
    : [];
  const closed = Boolean(deal && (deal.endedAt ?? deal.endsAt).getTime() <= Date.now());
  const maxReachable = await reachableCounts(executor, deal, closed);
  const active = event.items.filter((item) => {
    if (item.stage === 100 ? !event.celebrations : !event.reminders) {
      return false;
    }
    const count = (item.dealId ? paid : counts)?.[item.target];
    if (count == null || progressStage(count, item.threshold, item.groupSize) !== item.stage) {
      return false;
    }
    if (!item.dealId) {
      return true;
    }
    if (!deal || !paid) {
      return false;
    }
    if (item.stage === 100) {
      return pending.some((bonus) => bonus.ruleId + ':' + bonus.occurrence === item.key);
    }
    return !closed || maxReachable[item.target] >= item.threshold;
  });
  const wins = active.filter((item) => item.stage === 100);
  const best = wins[0] ?? active.find((item) => item.stage === 80) ?? active[0];
  if (!best) {
    return null;
  }
  const cash = wins.some((item) => item.dealId);
  let kind: AlertKind = best.stage === 80 ? 'near' : 'half';
  if (wins.length > 1) {
    kind = cash ? 'multiplePending' : 'multiple';
  } else if (wins.length === 1) {
    kind = cash ? 'pending' : 'reached';
  }
  const current = (best.dealId ? paid : counts)?.[best.target] ?? 0;
  return { kind, target: best.target, remaining: Math.max(0, best.threshold - current) };
}
