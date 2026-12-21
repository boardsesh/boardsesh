import { z } from 'zod';
import type { ReferralCounts, ReferralRuleInput } from '@boardsesh/shared-schema/referrals';

export const day = 86400000;
export const inClaimWindow = (signup: Date, now: Date) => now >= signup && now.getTime() < signup.getTime() + day;

export function anniversary(start: Date) {
  const end = new Date(start);
  end.setUTCFullYear(start.getUTCFullYear() + 1);
  if (end.getUTCMonth() !== start.getUTCMonth()) {
    end.setUTCDate(0);
  }
  return end;
}

export const dateInput = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .transform((value) => new Date(value));
const positive = z.int().positive().max(1_000_000_000);
const rule = z.object({
  target: z.enum(['signup', 'activation', 'retention']),
  amountCents: positive,
  threshold: positive,
  repeats: z.int().positive().max(1000),
});

export const dealInput = z
  .object({
    userId: z.string().min(1).max(255),
    instagram: z
      .string()
      .trim()
      .toLowerCase()
      .transform((input) => input.replace(/^@/, ''))
      .pipe(z.string().regex(/^(?!.*\.\.)(?!\.)[a-z0-9._]{1,30}(?<!\.)$/)),
    shortName: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]{1,6}$/)
      .nullish(),
    startsAt: dateInput,
    applePageId: z.uuid().nullish(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    budgetCents: positive,
    rules: z.array(rule).min(1).max(30),
  })
  .refine(
    ({ rules, budgetCents }) =>
      rules.reduce((sum, item) => sum + item.repeats, 0) <= 1000 &&
      rules.every((item) => item.threshold * item.repeats <= 1_000_000_000) &&
      rules.reduce((sum, item) => sum + item.repeats * item.amountCents, 0) === budgetCents,
    'The maximum of all rewards must equal the deal budget.',
  );

export const reviewInput = z
  .object({
    bonusId: z.uuid(),
    status: z.enum(['held', 'approved', 'paid', 'rejected']),
    reason: z.string().trim().min(1).max(500).nullish(),
    paidAt: dateInput.nullish(),
    reference: z.string().trim().min(1).max(128).nullish(),
  })
  .refine((input) => !['held', 'rejected'].includes(input.status) || Boolean(input.reason))
  .refine((input) => input.status !== 'paid' || Boolean(input.reference && input.paidAt));

export function canReview(current: string, next: string) {
  if (current === 'approved') {
    return next === 'paid';
  }
  return (current === 'pending' || current === 'held') && ['held', 'rejected', 'approved'].includes(next);
}

export function eligibleOccurrences(rule: ReferralRuleInput, counts: ReferralCounts) {
  return Math.min(rule.repeats, Math.floor((counts[rule.target] ?? 0) / rule.threshold));
}

export function progressStage(count: number, threshold: number, groupSize: number) {
  const progress = count - (threshold - groupSize);
  if (progress >= groupSize) {
    return 100;
  }
  if (progress * 5 >= groupSize * 4) {
    return 80;
  }
  if (progress * 2 >= groupSize) {
    return 50;
  }
  return 0;
}

export function visibleCounts(counts: ReferralCounts) {
  return counts.signup < 5 ? { ...counts, activation: null, retention: null, contributors: null } : counts;
}
