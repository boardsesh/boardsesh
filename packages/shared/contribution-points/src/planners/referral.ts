/**
 * Referral rows (`science-alignment.md` section 4), counted toward the rung
 * only. Mirrors `qualify_referral_cohort` (`model.py:315-344`) on Codex's
 * activation and retention signals (#8934, deviation D8):
 * 1. a cohort is an inviter's non-excluded referrals signed up in one UTC month;
 * 2. invitees whose activation row is vetoed leave the cohort (a veto frees the slot);
 * 3. walk the cohort by (`signed_up_at`, referred user id); an activated
 *    invitee takes a slot while fewer than 3 are taken;
 * 4. a slot holder earns `community_referral_activation` (10) at signup + 7
 *    days and, once retained, `community_referral_retention` (20) at signup +
 *    28 days. The slot holds for both milestones.
 * A row is written only once its `earned_at` is at or before the stored
 * referral cutoff, never against the wall clock, so a rebuild equals the
 * incremental ledger. No signup floor: the 5-signup floor is display only
 * (`displayedTotals`, D9).
 *
 * Facts a scoped run of `referral_cohort:<inviter>:<month>` needs: every
 * `referrals` row of the inviter, the vetoes and the cutoff.
 */
import { isNotSelf, isOverridden, overrideSet } from '../guards';
import type { LiveContributionKind } from '../kinds';
import { compareTimeThenKey, DAY_MS, utcMonth, utcMonthStart } from '../time';
import { priceFor, versionAt, type ContributionPriceVersion } from '../values';
import type { ContributionOverride, DesiredRow, ReferralFact } from '../types';
import { buildRow, earnerBucketKey, groupBy, inScope, NO_PLACE, sortRows, type ContributionPlanScope } from './facts';

/** Activation is earned at the end of Codex's activation window. */
export const REFERRAL_ACTIVATION_EARNED_AFTER_DAYS = 7;
/** Retention is earned at the end of Codex's retention window. */
export const REFERRAL_RETENTION_EARNED_AFTER_DAYS = 28;

export type ReferralFacts = {
  referrals: readonly ReferralFact[];
  /** `contribution_state.referral_cutoff`. Null writes nothing. */
  referralCutoff: Date | null;
  overrides?: readonly ContributionOverride[];
  priceVersions?: readonly ContributionPriceVersion[];
};

type ReferralMilestone = {
  kind: Extract<LiveContributionKind, 'community_referral_activation' | 'community_referral_retention'>;
  afterDays: number;
  reached: (referral: ReferralFact) => boolean;
};

const MILESTONES: readonly ReferralMilestone[] = [
  {
    kind: 'community_referral_activation',
    afterDays: REFERRAL_ACTIVATION_EARNED_AFTER_DAYS,
    reached: (referral) => referral.activated,
  },
  {
    kind: 'community_referral_retention',
    afterDays: REFERRAL_RETENTION_EARNED_AFTER_DAYS,
    reached: (referral) => referral.activated && referral.retained,
  },
];

function compareInviteOrder(left: ReferralFact, right: ReferralFact): number {
  return compareTimeThenKey(left.signedUpAt, left.referredUserId, right.signedUpAt, right.referredUserId);
}

/** The cohort's slot holders, in stable invite order. */
export function referralSlotHolders(
  cohort: readonly ReferralFact[],
  monthlyCap: number,
  vetoes: ReadonlySet<string>,
): ReferralFact[] {
  const holders: ReferralFact[] = [];
  for (const referral of [...cohort].sort(compareInviteOrder)) {
    if (holders.length >= monthlyCap) {
      break;
    }
    const vetoed = isOverridden(vetoes, referral.referrerId, 'community_referral_activation', referral.referredUserId);
    if (referral.activated && !vetoed) {
      holders.push(referral);
    }
  }
  return holders;
}

export function planReferralRows(facts: ReferralFacts, scope: ContributionPlanScope = {}): DesiredRow[] {
  const vetoes = overrideSet(facts.overrides);
  const counted = facts.referrals.filter(
    (referral) => !referral.excluded && isNotSelf(referral.referredUserId, referral.referrerId),
  );
  const cutoff = facts.referralCutoff;
  const rows: DesiredRow[] = [];
  if (cutoff === null) {
    return rows;
  }
  const cohorts = groupBy(counted, (referral) => earnerBucketKey(referral.referrerId, utcMonth(referral.signedUpAt)));
  for (const cohort of cohorts.values()) {
    const inviterId = cohort[0].referrerId;
    const month = utcMonth(cohort[0].signedUpAt);
    if (!inScope(scope, inviterId, month)) {
      continue;
    }
    const { config } = versionAt(utcMonthStart(month), facts.priceVersions);
    for (const referral of referralSlotHolders(cohort, config.referralMonthlyCap, vetoes)) {
      for (const milestone of MILESTONES) {
        const earnedAt = new Date(referral.signedUpAt.getTime() + milestone.afterDays * DAY_MS);
        if (
          !milestone.reached(referral) ||
          earnedAt.getTime() > cutoff.getTime() ||
          isOverridden(vetoes, inviterId, milestone.kind, referral.referredUserId)
        ) {
          continue;
        }
        const input = {
          userId: inviterId,
          actorId: referral.referredUserId,
          sourceId: referral.referredUserId,
          earnedAt,
          bucket: month,
          ...NO_PLACE,
        };
        rows.push(buildRow(milestone.kind, input, priceFor(milestone.kind, earnedAt, facts.priceVersions)));
      }
    }
  }
  return sortRows(rows);
}
