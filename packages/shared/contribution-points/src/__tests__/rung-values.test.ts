import { describe, expect, it } from 'vitest';
import { LIVE_CONTRIBUTION_KINDS, CONTRIBUTION_KINDS, COMMUNITY_BUILDER, isContributionKind } from '../kinds';
import { planRatingRows } from '../planners/rating';
import { rungFloor, rungFor } from '../rung';
import { CONTRIBUTION_PRICE_VERSIONS, priceFor, valuesAt, type ContributionPriceVersion } from '../values';
import { accounts, climb, NOON, tick } from './fixtures';

describe('rung curve', () => {
  it('follows the geometric ladder, then ×2.25', () => {
    expect(Array.from({ length: 12 }, (_, index) => rungFloor(index + 1))).toEqual([
      10, 40, 100, 250, 600, 1500, 3500, 8000, 18_000, 40_500, 91_125, 205_031,
    ]);
  });

  it('has no rung below 10 points', () => {
    expect(rungFor(0)).toEqual({ rung: null, floor: null, next: 10 });
    expect(rungFor(9)).toEqual({ rung: null, floor: null, next: 10 });
    expect(rungFor(10)).toEqual({ rung: 1, floor: 10, next: 40 });
  });

  it('260 points is Rung 4 with 340 to Rung 5', () => {
    const standing = rungFor(260);
    expect(standing).toEqual({ rung: 4, floor: 250, next: 600 });
    expect(standing.next - 260).toBe(340);
  });

  it('a floor is the first point of its rung', () => {
    expect(rungFor(17_999).rung).toBe(8);
    expect(rungFor(18_000).rung).toBe(9);
    expect(rungFor(40_500).rung).toBe(10);
  });
});

describe('price by date', () => {
  const versions: ContributionPriceVersion[] = [
    CONTRIBUTION_PRICE_VERSIONS[0],
    {
      version: 2,
      from: new Date('2026-07-01T00:00:00Z'),
      values: { ...CONTRIBUTION_PRICE_VERSIONS[0].values, help_rating: 3 },
    },
  ];

  it('prices a row by the version in force at its earned_at', () => {
    expect(valuesAt(new Date('2026-06-30T23:59:59Z'), versions).version).toBe(1);
    expect(valuesAt(new Date('2026-07-01T00:00:00Z'), versions).version).toBe(2);
    expect(priceFor('help_rating', new Date('2026-07-02T00:00:00Z'), versions)).toEqual({
      points: 3,
      configVersion: 2,
    });
  });

  it('a retune leaves earlier rows at their old price', () => {
    const facts = (createdAt: Date) => ({
      climbs: [climb()],
      ticks: [tick({ userId: 'rater', quality: 4, createdAt })],
      accounts: accounts('rater'),
      priceVersions: versions,
    });
    const [juneRow] = planRatingRows(facts(NOON)).filter((row) => row.kind === 'help_rating');
    const [julyRow] = planRatingRows(facts(new Date('2026-07-10T12:00:00Z'))).filter(
      (row) => row.kind === 'help_rating',
    );
    expect(juneRow).toMatchObject({ points: 1, configVersion: 1 });
    expect(julyRow).toMatchObject({ points: 3, configVersion: 2 });
  });

  it('ships the starting values from plan 5.3', () => {
    expect(valuesAt(NOON).values).toEqual({
      setting_send: 2,
      setting_early: 3,
      setting_star: 2,
      help_first_beta: 10,
      help_rating: 1,
      help_rating_scarce: 1,
      community_referral: 10,
    });
  });
});

describe('kinds', () => {
  it('every live kind has a price, and reserved kinds are named but unpriced', () => {
    const live = Object.entries(CONTRIBUTION_KINDS)
      .filter(([, config]) => config.status === 'live')
      .map(([kind]) => kind);
    expect(live).toEqual([...LIVE_CONTRIBUTION_KINDS]);
    expect(Object.keys(valuesAt(NOON).values).sort()).toEqual([...live].sort());
    expect(isContributionKind('help_beta_views')).toBe(true);
    expect(isContributionKind('toString')).toBe(false);
  });

  it('Community builder completes at 3', () => {
    expect(COMMUNITY_BUILDER).toEqual({ key: 'communityBuilder', threshold: 3 });
  });
});
