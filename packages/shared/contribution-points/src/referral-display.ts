/**
 * Shared referral display and alert rules (`referral-integration.md` sections
 * 6 and 9), so the backend and the mobile copy read the same numbers.
 */
import type { ContributionKind } from './kinds';
import type { RewardConfig } from './values';

/**
 * The numbers the taper copy interpolates, from the config's tiers:
 * - `activation` and `retention`: what each of the first tier's invitees earns;
 * - `full`: how many invitees a month the first tier covers (`{{full}}`);
 * - `half`: how many the second tier covers (`{{half}}`).
 * `full` is null with one tier (every invitee earns full points), and `half`
 * is null with fewer than three tiers (the second tier has no end).
 */
export type ReferralTaperCopy = {
  activation: number;
  retention: number;
  full: number | null;
  half: number | null;
};

export function referralTaperCopy(config: RewardConfig): ReferralTaperCopy {
  const [first, second, third] = config.referralTiers;
  if (!first) {
    throw new Error('contribution-points: no referral tiers configured');
  }
  return {
    activation: first.activationPoints,
    retention: first.retentionPoints,
    full: second ? second.fromPosition - 1 : null,
    half: second && third ? third.fromPosition - second.fromPosition : null,
  };
}

/**
 * How far back of the stored referral cutoff an activation row may be earned
 * and still raise a Community builder alert. Covers the hourly cutoff step and
 * a missed daily backstop.
 */
export const REFERRAL_ALERT_WINDOW_HOURS = 48;

const HOUR_MS = 3_600_000;

/**
 * Section 6.3: a worker tail page records an inviter's referral progress
 * loudly (with alerts) only when it inserted or restored an activation row
 * earned within `REFERRAL_ALERT_WINDOW_HOURS` of the stored cutoff, the normal
 * case where the hourly step just crossed it. Historic credit (Route B
 * `init`, late syncs of old invites) is silent: stages advance with no alert.
 * Rebuild pages are always silent; the caller decides that. Reads only the
 * stored cutoff and the rows, never the wall clock, so it is deterministic.
 */
export function isLoudReferralProgress(
  insertedOrRestored: readonly { kind: ContributionKind; earnedAt: Date }[],
  referralCutoff: Date | null,
): boolean {
  return freshReferralActivations(insertedOrRestored, referralCutoff) > 0;
}

/**
 * How many of the inserted or restored rows are fresh activation rows: earned
 * within the alert window before the cutoff. A loud page alerts only for the
 * Community builder goals these rows cross, not for goals the inviter's older
 * rows reached first (referral-progress.ts).
 */
export function freshReferralActivations(
  insertedOrRestored: readonly { kind: ContributionKind; earnedAt: Date }[],
  referralCutoff: Date | null,
): number {
  if (referralCutoff === null) {
    return 0;
  }
  const windowStart = referralCutoff.getTime() - REFERRAL_ALERT_WINDOW_HOURS * HOUR_MS;
  return insertedOrRestored.filter(
    (row) => row.kind === 'community_referral_activation' && row.earnedAt.getTime() > windowStart,
  ).length;
}
