/**
 * Dated price versions. A retune appends a version; a row keeps the price of
 * the version in force at its `earned_at`, so old rows only reprice when their
 * `earned_at` moves (and then through a superseding row, never in place).
 */
import type { LiveContributionKind } from './kinds';

export type ContributionValues = Readonly<Record<LiveContributionKind, number>>;

export type ContributionPriceVersion = {
  /** Stored on every row as `config_version`. */
  version: number;
  /** The version applies to rows earned at or after this instant. */
  from: Date;
  values: ContributionValues;
};

/**
 * Starting values (plan section 5.3), retuned after the replica dry run.
 * `setting_early`, `setting_star` and `help_rating_scarce` are bonuses: each
 * is its own row next to the base row, never a repriced base row.
 */
export const CONTRIBUTION_PRICE_VERSIONS: readonly ContributionPriceVersion[] = [
  {
    version: 1,
    // Epoch, so the launch backfill prices every historical row with version 1.
    from: new Date(0),
    values: {
      setting_send: 2,
      setting_early: 3,
      setting_star: 2,
      help_first_beta: 10,
      help_rating: 1,
      help_rating_scarce: 1,
      community_referral: 10,
    },
  },
];

/**
 * The price version in force at `earnedAt`: the latest version whose `from`
 * is at or before it. A time before every version gets the first one.
 */
export function valuesAt(
  earnedAt: Date,
  versions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): ContributionPriceVersion {
  if (versions.length === 0) {
    throw new Error('contribution-points: no price versions configured');
  }
  const byStart = [...versions].sort((left, right) => left.from.getTime() - right.from.getTime());
  let inForce = byStart[0];
  for (const priceVersion of byStart) {
    if (priceVersion.from.getTime() <= earnedAt.getTime()) {
      inForce = priceVersion;
    }
  }
  return inForce;
}

/** Points and `config_version` for one row of `kind` earned at `earnedAt`. */
export function priceFor(
  kind: LiveContributionKind,
  earnedAt: Date,
  versions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): { points: number; configVersion: number } {
  const priceVersion = valuesAt(earnedAt, versions);
  return { points: priceVersion.values[kind], configVersion: priceVersion.version };
}
