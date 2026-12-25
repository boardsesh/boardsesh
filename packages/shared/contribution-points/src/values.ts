/**
 * Prices and caps: the boardsesh-science `RewardConfig`, key for key from
 * `reports/selected-configuration.json` (branch `research/karma-reward-model`),
 * camelCased. The science calls it a reference candidate; it ships as one
 * config and is retuned after the replica dry run.
 *
 * Dated versions: a retune appends a version. A row keeps the price of the
 * version in force at its `earned_at`, and a cap uses the version in force at
 * its bucket's start (Monday 00:00 UTC, or the 1st of the month).
 */
import type { LiveContributionKind } from './kinds';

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
  referralActivationPoints: number;
  referralRetentionPoints: number;
  referralMonthlyCap: number;
}>;

export type ContributionPriceVersion = {
  /** Stored on every row as `config_version`. */
  version: number;
  /** The version applies from this instant. */
  from: Date;
  config: RewardConfig;
};

/** `selected-configuration.json`, unchanged. */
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
  referralActivationPoints: 10,
  referralRetentionPoints: 20,
  referralMonthlyCap: 3,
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

/** Kinds with one flat price. Strength is priced from the grade (`strengthPoints`). */
export type FlatPricedKind = Exclude<LiveContributionKind, 'climb_strength'>;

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
  community_referral_activation: 'referralActivationPoints',
  community_referral_retention: 'referralRetentionPoints',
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
