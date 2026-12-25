/**
 * Referral rows (`referral-integration.md` sections 2 and 3), counted toward
 * the rung only. Built on `qualify_referral_cohort` (`model.py:315-344`) and
 * Codex's activation and retention signals (#8934, deviation D8), with the
 * owner's taper in place of the cap of 3 (deviation D12):
 * 1. a cohort is an inviter's referrals signed up in one UTC month;
 * 2. excluded and self referrals, invitees who never activated and invitees
 *    whose activation row is vetoed, or whose month or inviter is blocked,
 *    take no position (`countsInReferralRanking`);
 * 3. the rest are ranked by (`signed_up_at`, referred user id), position 1 first;
 * 4. each ranked invitee earns `community_referral_activation` at signup + 7
 *    days and, once retained, `community_referral_retention` at signup + 28
 *    days, both priced by its position's tier (`referralPriceFor`);
 * 5. an optional per-cohort ceiling (`referralCohortCeiling`) trims the row
 *    that crosses it and drops later ones, in `earned_at` order (position,
 *    then activation first, on a tie). Spec 3.1(a) said "interleaved by
 *    position"; that let an earlier invitee's retention, set the normal way
 *    before day 28, take budget from a later activation row already written.
 * Positions and the ceiling are computed from facts only. The stored referral
 * cutoff decides only whether a row is written yet, never its value: a row is
 * written once its `earned_at` is at or before the cutoff, never against the
 * wall clock, so a rebuild equals the incremental ledger. No signup floor:
 * the 5-signup floor is display only (`displayedTotals`, D9). `needs_review`,
 * `deal_id`, `check_after` and `claimed_at` are never read (section 2).
 *
 * Facts a scoped run of `referral_cohort:<inviter>:<month>` needs: every
 * `referrals` row of the inviter, the vetoes and the cutoff.
 */
import { isNotSelf, isOverridden, overrideSet } from '../guards';
import type { ReferralKind } from '../kinds';
import { REFERRAL_INVITER_BLOCK_SOURCE_ID, referralCohortBlockSourceId } from '../referral-blocks';
import { compareTimeThenKey, DAY_MS, utcMonth } from '../time';
import { referralPriceFor, referralVersionFor, type ContributionPriceVersion } from '../values';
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

/** An invitee that holds a taper position. `position` is 1-based. */
export type RankedInvitee = { referral: ReferralFact; position: number };

type ReferralMilestone = {
  kind: ReferralKind;
  reached: (referral: ReferralFact) => boolean;
};

/** A reached, unvetoed milestone of a ranked invitee, before pricing. */
type ReferralCandidate = RankedInvitee & { kind: ReferralKind; order: number; earnedAt: Date };

/** A ranked invitee's activation comes before its retention. */
const MILESTONES: readonly ReferralMilestone[] = [
  { kind: 'community_referral_activation', reached: (referral) => referral.activated },
  { kind: 'community_referral_retention', reached: (referral) => referral.activated && referral.retained },
];

/** When a referral row of `kind` is earned: the end of Codex's window for it, in fixed 24-hour days. */
export function referralEarnedAt(kind: ReferralKind, signedUpAt: Date): Date {
  const afterDays =
    kind === 'community_referral_activation'
      ? REFERRAL_ACTIVATION_EARNED_AFTER_DAYS
      : REFERRAL_RETENTION_EARNED_AFTER_DAYS;
  return new Date(signedUpAt.getTime() + afterDays * DAY_MS);
}

/**
 * Section 2's eligibility as one guard: a `referrals` row takes a taper
 * position when it is not excluded, not a self-referral, activated, and no
 * activation override covers it: not the invite's own veto, not a block on
 * its signup month, not a block on every invite of its inviter
 * (referral-blocks.ts). Blocks cover invites added after them too.
 */
export function countsInReferralRanking(referral: ReferralFact, vetoes: ReadonlySet<string>): boolean {
  const vetoed = (sourceId: string) =>
    isOverridden(vetoes, referral.referrerId, 'community_referral_activation', sourceId);
  return (
    !referral.excluded &&
    isNotSelf(referral.referredUserId, referral.referrerId) &&
    referral.activated &&
    !vetoed(referral.referredUserId) &&
    !vetoed(referralCohortBlockSourceId(utcMonth(referral.signedUpAt))) &&
    !vetoed(REFERRAL_INVITER_BLOCK_SOURCE_ID)
  );
}

function compareInviteOrder(left: ReferralFact, right: ReferralFact): number {
  return compareTimeThenKey(left.signedUpAt, left.referredUserId, right.signedUpAt, right.referredUserId);
}

/**
 * The cohort's ranked invitees: rows not excluded, not self, activated, and
 * whose activation kind is not vetoed, in stable invite order (`signedUpAt`,
 * then referred user id). Positions come from facts only, never the cutoff.
 */
export function rankReferralCohort(cohort: readonly ReferralFact[], vetoes: ReadonlySet<string>): RankedInvitee[] {
  return cohort
    .filter((referral) => countsInReferralRanking(referral, vetoes))
    .sort(compareInviteOrder)
    .map((referral, index) => ({ referral, position: index + 1 }));
}

/** Ceiling spend order: `earned_at`, then position, then activation before retention. */
function compareSpendOrder(left: ReferralCandidate, right: ReferralCandidate): number {
  return (
    left.earnedAt.getTime() - right.earnedAt.getTime() || left.position - right.position || left.order - right.order
  );
}

/** Every reached milestone of every ranked invitee whose kind is not vetoed, in spend order. */
function cohortCandidates(cohort: readonly ReferralFact[], vetoes: ReadonlySet<string>): ReferralCandidate[] {
  return rankReferralCohort(cohort, vetoes)
    .flatMap((ranked) =>
      MILESTONES.flatMap((milestone, order) =>
        milestone.reached(ranked.referral) &&
        !isOverridden(vetoes, ranked.referral.referrerId, milestone.kind, ranked.referral.referredUserId)
          ? [
              {
                ...ranked,
                kind: milestone.kind,
                order,
                earnedAt: referralEarnedAt(milestone.kind, ranked.referral.signedUpAt),
              },
            ]
          : [],
      ),
    )
    .sort(compareSpendOrder);
}

/**
 * One cohort's rows, cutoff aside, each priced by its position's tier. A row
 * priced 0 (a terminal tier) is skipped and its invitee keeps the position.
 * The ceiling, when set, trims the crossing row to the remainder and drops
 * later rows, in `earned_at` order. The rows already past any cutoff are then
 * a prefix of that order, so a row reached but not yet earned can never take
 * budget from a written one: advancing the cutoff or a retention set before
 * day 28 never reprices a written row. Only a late sync can, as with the taper.
 */
function planCohortRows(
  cohort: readonly ReferralFact[],
  month: string,
  vetoes: ReadonlySet<string>,
  priceVersions: readonly ContributionPriceVersion[] | undefined,
): DesiredRow[] {
  const ceiling = referralVersionFor(month, priceVersions).config.referralCohortCeiling;
  let remaining = ceiling ?? Number.POSITIVE_INFINITY;
  const rows: DesiredRow[] = [];
  for (const { referral, position, kind, earnedAt } of cohortCandidates(cohort, vetoes)) {
    const price = referralPriceFor(kind, position, month, priceVersions);
    const points = Math.min(price.points, remaining);
    if (points <= 0) {
      continue;
    }
    remaining -= points;
    const input = {
      userId: referral.referrerId,
      actorId: referral.referredUserId,
      sourceId: referral.referredUserId,
      earnedAt,
      bucket: month,
      ...NO_PLACE,
    };
    rows.push(buildRow(kind, input, { points, configVersion: price.configVersion }));
  }
  return rows;
}

export function planReferralRows(facts: ReferralFacts, scope: ContributionPlanScope = {}): DesiredRow[] {
  const cutoff = facts.referralCutoff;
  if (cutoff === null) {
    return [];
  }
  const vetoes = overrideSet(facts.overrides);
  const cohorts = groupBy(facts.referrals, (referral) =>
    earnerBucketKey(referral.referrerId, utcMonth(referral.signedUpAt)),
  );
  const rows: DesiredRow[] = [];
  for (const cohort of cohorts.values()) {
    const inviterId = cohort[0].referrerId;
    const month = utcMonth(cohort[0].signedUpAt);
    if (!inScope(scope, inviterId, month)) {
      continue;
    }
    for (const row of planCohortRows(cohort, month, vetoes, facts.priceVersions)) {
      if (row.earnedAt.getTime() <= cutoff.getTime()) {
        rows.push(row);
      }
    }
  }
  return sortRows(rows);
}
