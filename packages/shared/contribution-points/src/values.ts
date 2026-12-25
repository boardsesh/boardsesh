/**
 * Prices and caps: the boardsesh-science `RewardConfig`, key for key from
 * `reports/selected-configuration.json` (branch `research/karma-reward-model`),
 * camelCased. The science calls it a reference candidate; it ships as one
 * config and is retuned after the replica dry run.
 *
 * Dated versions: a retune appends a version. A row keeps the price of the
 * version in force at its `earned_at`, and a cap uses the version in force at
 * its bucket's start (Monday 00:00 UTC). A referral row is the exception: its
 * tier and points both come from the version in force at its signup-month
 * cohort's start (`referralPriceFor`).
 */
import { COMMUNITY_BUILDER, type LiveContributionKind, type ReferralKind } from './kinds';
import { utcMonthStart } from './time';

/** One taper step: invitees at `fromPosition` and later (until the next step) earn these. */
export type ReferralTier = Readonly<{ fromPosition: number; activationPoints: number; retentionPoints: number }>;

export type RewardConfig = Readonly<{
  ratingFieldPoints: number;
  scarcityBonus: number;
  sendPoints: number;
  participationPoints: number;
  sendCap: number;
  strengthCap: number;
  strengthBonusCap: number;
  includeCatalogueFallback: boolean;
  ratingBundleCap: number;
  notePoints: number;
  noteCap: number;
  feedbackPoints: number;
  helpfulFeedbackBonus: number;
  retestPoints: number;
  feedbackSlotCap: number;
  betaFirstPoints: number;
  betaWantedPoints: number;
  betaAlternativePoints: number;
  betaCap: number;
  setterEarlyPoints: number;
  setterLaterPoints: number;
  setterWeeklyCap: number;
  /**
   * The referral taper (owner override, 21 Dec 2026; deviation D12): the
   * science's cap of 3 invitees per signup-month cohort (`model.py:315-344`)
   * is replaced by tiers over the invitee's 1-based position in the cohort.
   */
  referralTiers: readonly ReferralTier[];
  /**
   * Points one inviter may earn from one signup-month cohort, or null for no
   * ceiling (owner decision 6, option a). Rows count in `earned_at` order
   * (position, then activation first, on a tie); the crossing row is trimmed
   * to the remainder. At least what positions 1 to `COMMUNITY_BUILDER.threshold`
   * earn, so a single cohort can always unlock Community builder.
   */
  referralCohortCeiling: number | null;
}>;

export type ContributionPriceVersion = {
  /** Stored on every row as `config_version`. */
  version: number;
  /** The version applies from this instant. */
  from: Date;
  config: RewardConfig;
};

/**
 * `selected-configuration.json`, with the owner's referral taper (21 Dec 2026)
 * in place of `referralActivationPoints`, `referralRetentionPoints` and
 * `referralMonthlyCap` (deviation D12).
 */
export const SCIENCE_REWARD_CONFIG: RewardConfig = {
  ratingFieldPoints: 2,
  scarcityBonus: 1,
  sendPoints: 5,
  participationPoints: 5,
  sendCap: 30,
  strengthCap: 10,
  strengthBonusCap: 5,
  includeCatalogueFallback: true,
  ratingBundleCap: 30,
  notePoints: 4,
  noteCap: 10,
  feedbackPoints: 10,
  helpfulFeedbackBonus: 2,
  retestPoints: 5,
  feedbackSlotCap: 5,
  betaFirstPoints: 20,
  betaWantedPoints: 30,
  betaAlternativePoints: 10,
  betaCap: 3,
  setterEarlyPoints: 3,
  setterLaterPoints: 1,
  setterWeeklyCap: 50,
  referralTiers: [
    { fromPosition: 1, activationPoints: 10, retentionPoints: 20 },
    { fromPosition: 4, activationPoints: 5, retentionPoints: 10 },
    { fromPosition: 11, activationPoints: 2, retentionPoints: 5 },
  ],
  // Owner decision 6: no bound on the taper's tail.
  referralCohortCeiling: null,
};

/**
 * Version 1 replaces the earlier provisional prices in place: nothing had
 * shipped or been backfilled. The first real retune appends version 2.
 */
export const CONTRIBUTION_PRICE_VERSIONS: readonly ContributionPriceVersion[] = [
  // Epoch, so the launch backfill prices every historical row with version 1.
  { version: 1, from: new Date(0), config: SCIENCE_REWARD_CONFIG },
];

/**
 * Rung floors, Rung 1 to Rung 10, then each floor doubles. Provisional
 * (`science-alignment.md` section 5): recalibrated by the dry run and never
 * in public copy.
 */
export const RUNG_FLOORS = [25, 60, 125, 250, 500, 1000, 2000, 4000, 8000, 16_000] as const;

/** Each floor past the table is the previous floor times this. */
export const RUNG_GROWTH_AFTER_TABLE = 2;

/**
 * The version in force at `at`: the latest version whose `from` is at or
 * before it. A time before every version gets the first one.
 */
export function versionAt(
  at: Date,
  versions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): ContributionPriceVersion {
  if (versions.length === 0) {
    throw new Error('contribution-points: no price versions configured');
  }
  const byStart = [...versions].sort((left, right) => left.from.getTime() - right.from.getTime());
  let inForce = byStart[0];
  for (const priceVersion of byStart) {
    if (priceVersion.from.getTime() <= at.getTime()) {
      inForce = priceVersion;
    }
  }
  return inForce;
}

/**
 * Kinds with one flat price. Strength is priced from the grade
 * (`strengthPoints`), referrals from the taper (`referralPriceFor`).
 */
export type FlatPricedKind = Exclude<LiveContributionKind, 'climb_strength' | ReferralKind>;

type PointsConfigKey = {
  [Key in keyof RewardConfig]: RewardConfig[Key] extends number ? Key : never;
}[keyof RewardConfig];

const FLAT_PRICE_KEYS: Record<FlatPricedKind, PointsConfigKey> = {
  climb_participation: 'participationPoints',
  climb_first_send: 'sendPoints',
  help_rating_quality: 'ratingFieldPoints',
  help_rating_grade: 'ratingFieldPoints',
  help_rating_quality_scarce: 'scarcityBonus',
  help_rating_grade_scarce: 'scarcityBonus',
  help_beta_first: 'betaFirstPoints',
  help_beta_wanted: 'betaWantedPoints',
  help_beta_alternative: 'betaAlternativePoints',
  setting_early: 'setterEarlyPoints',
  setting_later: 'setterLaterPoints',
};

export type Price = { points: number; configVersion: number };

/** Points and `config_version` for one row of a flat-priced kind earned at `earnedAt`. */
export function priceFor(
  kind: FlatPricedKind,
  earnedAt: Date,
  versions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): Price {
  const { config, version } = versionAt(earnedAt, versions);
  return { points: config[FLAT_PRICE_KEYS[kind]], configVersion: version };
}

/** A strength bonus: `min(grade_bonus, strengthBonusCap)` (`model.py:241`). */
export function strengthPoints(gradeBonus: number, config: RewardConfig): number {
  return Math.max(0, Math.min(gradeBonus, config.strengthBonusCap));
}

/** The strength row's price at `earnedAt`. */
export function strengthPriceFor(
  gradeBonus: number,
  earnedAt: Date,
  versions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): Price {
  const { config, version } = versionAt(earnedAt, versions);
  return { points: strengthPoints(gradeBonus, config), configVersion: version };
}

const COHORT_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Tiers start at position 1 and ascend strictly. Every tier pays more than 0
 * for both kinds, except that the last tier may pay 0 for both: a terminal
 * tier that stops paying (owner decision 6, option b). It must start after
 * position `COMMUNITY_BUILDER.threshold`, or no cohort could reach Community
 * builder, which counts live activation rows. Points are whole.
 */
export function assertValidReferralTiers(tiers: readonly ReferralTier[]): void {
  if (tiers.length === 0 || tiers[0].fromPosition !== 1) {
    throw new Error('contribution-points: referral tiers must start at position 1');
  }
  tiers.forEach((tier, index) => {
    if (!Number.isInteger(tier.fromPosition) || (index > 0 && tier.fromPosition <= tiers[index - 1].fromPosition)) {
      throw new Error(`contribution-points: referral tier ${index} must start after the previous tier`);
    }
    const points = [tier.activationPoints, tier.retentionPoints];
    if (!points.every((value) => Number.isInteger(value) && value >= 0)) {
      throw new Error(`contribution-points: referral tier ${index} must pay whole, non-negative points`);
    }
    const terminal = index === tiers.length - 1 && points.every((value) => value === 0);
    if (!terminal && !points.every((value) => value > 0)) {
      throw new Error(`contribution-points: only the last referral tier may pay 0, and then for both kinds`);
    }
    if (terminal && tier.fromPosition <= COMMUNITY_BUILDER.threshold) {
      throw new Error(
        `contribution-points: a 0-point referral tier from position ${tier.fromPosition} makes Community builder unreachable`,
      );
    }
  });
}

/**
 * `assertValidReferralTiers`, plus a cohort ceiling that is null or a whole
 * number no lower than what positions 1 to `COMMUNITY_BUILDER.threshold` earn
 * for activation and retention. A lower ceiling lets early retention rows use
 * the budget before a third activation row, so Community builder could not
 * unlock from one cohort.
 */
export function assertValidReferralConfig(config: RewardConfig): void {
  assertValidReferralTiers(config.referralTiers);
  const ceiling = config.referralCohortCeiling;
  if (ceiling === null) {
    return;
  }
  if (!(Number.isInteger(ceiling) && ceiling > 0)) {
    throw new Error(`contribution-points: referral cohort ceiling must be null or above 0, not ${ceiling}`);
  }
  let floor = 0;
  for (let position = 1; position <= COMMUNITY_BUILDER.threshold; position += 1) {
    const tier = referralTier(position, config);
    floor += tier.activationPoints + tier.retentionPoints;
  }
  if (ceiling < floor) {
    throw new Error(
      `contribution-points: a referral cohort ceiling of ${ceiling} is below ${floor}, so Community builder is unreachable`,
    );
  }
}

/** The tier for a 1-based position in a signup-month cohort. Throws on position < 1. */
export function referralTier(position: number, config: RewardConfig): ReferralTier {
  if (!Number.isInteger(position) || position < 1) {
    throw new Error(`contribution-points: no referral position ${position}`);
  }
  let inForce: ReferralTier | undefined;
  for (const tier of config.referralTiers) {
    if (tier.fromPosition <= position) {
      inForce = tier;
    }
  }
  if (!inForce) {
    throw new Error('contribution-points: referral tiers must start at position 1');
  }
  return inForce;
}

/** The version that prices a signup-month cohort: the one in force at the month's start. */
export function referralVersionFor(
  cohortMonth: string,
  versions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): ContributionPriceVersion {
  if (!COHORT_MONTH.test(cohortMonth)) {
    throw new Error(`contribution-points: not a cohort month: ${cohortMonth}`);
  }
  return versionAt(utcMonthStart(cohortMonth), versions);
}

/**
 * Points and `config_version` of a referral row at `position` (1-based) in its
 * signup-month cohort. The version is the one in force at the cohort month's
 * start, for both the tier and the points, so a mid-month retune never prices
 * one cohort two ways. A terminal tier prices 0: the planner writes no row.
 */
export function referralPriceFor(
  kind: ReferralKind,
  position: number,
  cohortMonth: string,
  versions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): Price {
  const { config, version } = referralVersionFor(cohortMonth, versions);
  const tier = referralTier(position, config);
  const points = kind === 'community_referral_activation' ? tier.activationPoints : tier.retentionPoints;
  return { points, configVersion: version };
}
