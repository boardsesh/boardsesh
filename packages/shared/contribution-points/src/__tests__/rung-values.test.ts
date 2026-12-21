import { describe, expect, it } from 'vitest';
import {
  CONTRIBUTION_KIND_FAMILIES,
  CONTRIBUTION_KINDS,
  COMMUNITY_BUILDER,
  COMMUNITY_BUILDER_KIND,
  countsTowardKarma,
  isReferralKind,
  isContributionKind,
  kindFamilyOf,
  LIVE_CONTRIBUTION_KINDS,
  parseWeekSourceId,
  weekSourceId,
} from '../kinds';
import { planRatingRows } from '../planners/rating';
import { displayedTotals, rungFloor, rungFor, showsReferrals } from '../rung';
import {
  CONTRIBUTION_PRICE_VERSIONS,
  priceFor,
  SCIENCE_REWARD_CONFIG,
  strengthPoints,
  strengthPriceFor,
  versionAt,
  type ContributionPriceVersion,
  type FlatPricedKind,
} from '../values';
import { climb, NOON, tick } from './fixtures';

describe('rung ladder (provisional, science-alignment.md section 5)', () => {
  it('follows the table, then doubles', () => {
    expect(Array.from({ length: 12 }, (_, index) => rungFloor(index + 1))).toEqual([
      25, 60, 125, 250, 500, 1000, 2000, 4000, 8000, 16_000, 32_000, 64_000,
    ]);
    expect(() => rungFloor(0)).toThrow();
  });

  it('has no rung below 25 points; a floor is the first point of its rung', () => {
    expect(rungFor(24)).toEqual({ rung: null, floor: null, next: 25 });
    expect(rungFor(25)).toEqual({ rung: 1, floor: 25, next: 60 });
    expect(rungFor(7999).rung).toBe(8);
    expect(rungFor(8000).rung).toBe(9);
  });

  it('the median week (29) is Rung 1; sustained p90 for six weeks (546) is Rung 5', () => {
    expect(rungFor(29).rung).toBe(1);
    expect(rungFor(91 * 6).rung).toBe(5);
  });
});

describe('referral display floor (4.4, D9)', () => {
  const totals = { lifetimePoints: 190, climbingPoints: 100, settingPoints: 20, helpPoints: 40, communityPoints: 30 };

  it('leaves community points out of every displayed figure below 5 counted signups', () => {
    expect(showsReferrals(4)).toBe(false);
    expect(displayedTotals(totals, 4)).toEqual({ ...totals, lifetimePoints: 160, communityPoints: 0 });
  });

  it('shows them from 5, and hides them again below 5 without revoking', () => {
    expect(displayedTotals(totals, 5)).toEqual(totals);
    expect(displayedTotals(totals, 3)).toEqual(displayedTotals(totals, 4));
  });
});

describe('config', () => {
  it('ships selected-configuration.json key for key as version 1 from the epoch', () => {
    expect(CONTRIBUTION_PRICE_VERSIONS).toEqual([{ version: 1, from: new Date(0), config: SCIENCE_REWARD_CONFIG }]);
    expect(SCIENCE_REWARD_CONFIG).toEqual({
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
      // D12: the owner's taper replaces referralActivationPoints, referralRetentionPoints and referralMonthlyCap.
      referralTiers: [
        { fromPosition: 1, activationPoints: 10, retentionPoints: 20 },
        { fromPosition: 4, activationPoints: 5, retentionPoints: 10 },
        { fromPosition: 11, activationPoints: 2, retentionPoints: 5 },
      ],
      referralCohortCeiling: null,
    });
  });

  it('prices every flat kind from its config key', () => {
    const expected: Record<FlatPricedKind, number> = {
      climb_participation: 5,
      climb_first_send: 5,
      help_rating_quality: 2,
      help_rating_grade: 2,
      help_rating_quality_scarce: 1,
      help_rating_grade_scarce: 1,
      help_beta_first: 20,
      help_beta_wanted: 30,
      help_beta_alternative: 10,
      setting_early: 3,
      setting_later: 1,
    };
    for (const [kind, points] of Object.entries(expected)) {
      expect(priceFor(kind as FlatPricedKind, NOON)).toEqual({ points, configVersion: 1 });
    }
  });

  it('prices strength as min(grade_bonus, 5)', () => {
    expect([0, 1, 5, 7].map((gradeBonus) => strengthPoints(gradeBonus, SCIENCE_REWARD_CONFIG))).toEqual([0, 1, 5, 5]);
    expect(strengthPriceFor(3, NOON)).toEqual({ points: 3, configVersion: 1 });
  });

  it('a retune prices rows by earned_at and leaves earlier rows at their old price', () => {
    const versions: ContributionPriceVersion[] = [
      CONTRIBUTION_PRICE_VERSIONS[0],
      {
        version: 2,
        from: new Date('2026-07-01T00:00:00Z'),
        config: { ...SCIENCE_REWARD_CONFIG, ratingFieldPoints: 3 },
      },
    ];
    expect(versionAt(new Date('2026-06-30T23:59:59Z'), versions).version).toBe(1);
    expect(versionAt(new Date('2026-07-01T00:00:00Z'), versions).version).toBe(2);
    const fieldRow = (createdAt: Date) =>
      planRatingRows({ climbs: [climb()], ticks: [tick({ quality: 4, createdAt })], priceVersions: versions }).find(
        (row) => row.kind === 'help_rating_quality',
      );
    expect(fieldRow(NOON)).toMatchObject({ points: 2, configVersion: 1 });
    expect(fieldRow(new Date('2026-07-10T12:00:00Z'))).toMatchObject({ points: 3, configVersion: 2 });
    expect(() => versionAt(NOON, [])).toThrow();
  });
});

describe('kinds', () => {
  it('families hold exactly the live kinds; reserved kinds are named but unplanned', () => {
    const live = Object.entries(CONTRIBUTION_KINDS)
      .filter(([, config]) => config.status === 'live')
      .map(([kind]) => kind);
    expect([...LIVE_CONTRIBUTION_KINDS].sort()).toEqual(live.sort());
    expect(kindFamilyOf('help_note')).toBeNull();
    expect(kindFamilyOf('setting_later')).toBe('setting');
    for (const dropped of [
      'setting_send',
      'setting_star',
      'help_beta_views',
      'help_first_beta',
      'community_referral',
    ]) {
      expect(isContributionKind(dropped)).toBe(false);
    }
    expect(isContributionKind('toString')).toBe(false);
  });

  it('karma is the help subset: ratings, notes, feedback and beta', () => {
    const karmaKinds = Object.keys(CONTRIBUTION_KINDS).filter((kind) =>
      countsTowardKarma(kind as keyof typeof CONTRIBUTION_KINDS),
    );
    expect(karmaKinds.every((kind) => kind.startsWith('help_'))).toBe(true);
    expect(CONTRIBUTION_KIND_FAMILIES.climbing.some((kind) => countsTowardKarma(kind))).toBe(false);
  });

  it('week source ids round-trip', () => {
    expect(parseWeekSourceId(weekSourceId('2026-W24'))).toBe('2026-W24');
    expect(parseWeekSourceId('kilter:climb')).toBeNull();
  });

  it('Community builder completes at 3 live activation rows', () => {
    expect(COMMUNITY_BUILDER).toEqual({ key: 'communityBuilder', threshold: 3 });
    expect(COMMUNITY_BUILDER_KIND).toBe('community_referral_activation');
  });

  it('referral kinds are the referral family', () => {
    expect(LIVE_CONTRIBUTION_KINDS.filter(isReferralKind)).toEqual([...CONTRIBUTION_KIND_FAMILIES.referral]);
  });
});
