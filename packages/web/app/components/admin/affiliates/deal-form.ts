import type { ReferralDeal, ReferralRuleInput, ReferralTarget } from '@boardsesh/shared-schema/referrals';

export type RuleDraft = { target: ReferralTarget; threshold: string; amount: string; repeats: string };

export function emptyRule(): RuleDraft {
  return { target: 'signup', threshold: '', amount: '', repeats: '1' };
}

export function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

export function formatMoney(cents: number, currency: string, locale: string) {
  // Deal amounts are entered and stored in cents, including currencies with a different default precision.
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function wholeCount(raw: string, limit: number) {
  return /^\d+$/.test(raw) && Number(raw) <= limit ? Number(raw) : 0;
}

/** Reject extra precision and separators that could change a financial commitment. */
export function readCents(raw: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(raw.trim());
  if (!match) {
    return 0;
  }
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents <= 1_000_000_000 ? cents : 0;
}

export function calculateDeal(budget: string, drafts: RuleDraft[]) {
  const budgetCents = readCents(budget);
  const rules: ReferralRuleInput[] = drafts.map((draft) => ({
    target: draft.target,
    threshold: wholeCount(draft.threshold, 1_000_000_000),
    amountCents: readCents(draft.amount),
    repeats: wholeCount(draft.repeats, 1000),
  }));
  const totalCents = rules.reduce((sum, rule) => sum + rule.amountCents * rule.repeats, 0);
  const payments = rules.reduce((sum, rule) => sum + rule.repeats, 0);
  const valid = Boolean(
    budgetCents &&
    rules.length &&
    rules.length <= 30 &&
    payments <= 1000 &&
    rules.every(
      ({ threshold, amountCents, repeats }) =>
        amountCents && threshold && repeats && threshold * repeats <= 1_000_000_000,
    ),
  );
  return { totalCents, budgetCents, rules, valid, balanced: valid && budgetCents === totalCents };
}

export function pendingReview(deal: ReferralDeal) {
  if (!deal.userId) {
    return 0;
  }
  return deal.bonuses.filter((bonus) => bonus.status === 'pending' || bonus.status === 'held').length;
}
