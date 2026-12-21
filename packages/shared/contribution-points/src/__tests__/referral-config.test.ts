import { describe, expect, it } from 'vitest';
import { earnerBucketKey, sortRows } from '../planners/facts';
import { planReferralRows } from '../planners/referral';
import { isLoudReferralProgress, REFERRAL_ALERT_WINDOW_HOURS, referralTaperCopy } from '../referral-display';
import type { ReferralFact } from '../types';
import {
  assertValidReferralConfig,
  assertValidReferralTiers,
  CONTRIBUTION_PRICE_VERSIONS,
  referralPriceFor,
  referralTier,
  SCIENCE_REWARD_CONFIG,
  type ContributionPriceVersion,
  type RewardConfig,
} from '../values';
import { daysAfter, minutesAfter, NOON, pointsOf, referral } from './fixtures';

const LATE_CUTOFF = new Date('2027-06-01T00:00:00Z');
const SCIENCE_TIERS = SCIENCE_REWARD_CONFIG.referralTiers;

/** `count` activated and retained invitees signed up a minute apart, from `start`. */
function invitees(count: number, start = NOON, referrerId = 'inviter'): ReferralFact[] {
  return Array.from({ length: count }, (_, index) =>
    referral({
      referredUserId: `${referrerId}-${String(index).padStart(2, '0')}`,
      referrerId,
      signedUpAt: minutesAfter(start, index),
      retained: true,
    }),
  );
}

/** Version 1 with `changes` applied, as the only version. */
function only(changes: Partial<RewardConfig>): ContributionPriceVersion[] {
  return [{ version: 1, from: new Date(0), config: { ...SCIENCE_REWARD_CONFIG, ...changes } }];
}

/** Rows in invite order: activation before retention at each position. */
function inPositionOrder(rows: ReturnType<typeof planReferralRows>) {
  return [...rows].sort(
    (left, right) => left.sourceId.localeCompare(right.sourceId) || left.earnedAt.getTime() - right.earnedAt.getTime(),
  );
}

describe('tiers', () => {
  it('every shipped price version has valid tiers and ceiling', () => {
    for (const { config } of CONTRIBUTION_PRICE_VERSIONS) {
      expect(() => assertValidReferralTiers(config.referralTiers)).not.toThrow();
      expect(() => assertValidReferralConfig(config)).not.toThrow();
    }
  });

  it.each([
    ['no tiers', []],
    ['a first tier past position 1', [{ fromPosition: 2, activationPoints: 10, retentionPoints: 20 }]],
    ['a position-0 tier', [{ fromPosition: 0, activationPoints: 10, retentionPoints: 20 }]],
    ['unsorted tiers', [SCIENCE_TIERS[0], SCIENCE_TIERS[2], SCIENCE_TIERS[1]]],
    ['a repeated position', [SCIENCE_TIERS[0], SCIENCE_TIERS[1], { ...SCIENCE_TIERS[2], fromPosition: 4 }]],
    [
      'a zero-point tier that is not last',
      [SCIENCE_TIERS[0], { ...SCIENCE_TIERS[1], activationPoints: 0, retentionPoints: 0 }, SCIENCE_TIERS[2]],
    ],
    ['a last tier that pays 0 for one kind only', [SCIENCE_TIERS[0], { ...SCIENCE_TIERS[1], retentionPoints: 0 }]],
    ['fractional points', [{ ...SCIENCE_TIERS[0], activationPoints: 2.5 }]],
  ])('rejects %s', (_, tiers) => {
    expect(() => assertValidReferralTiers(tiers)).toThrow();
  });

  it('accepts a last tier that pays 0 for both kinds', () => {
    const terminal = [...SCIENCE_TIERS, { fromPosition: 31, activationPoints: 0, retentionPoints: 0 }];
    expect(() => assertValidReferralTiers(terminal)).not.toThrow();
  });

  it('rejects a ceiling of 0 or below, or a fraction', () => {
    for (const referralCohortCeiling of [0, -5, 12.5]) {
      expect(() => assertValidReferralConfig({ ...SCIENCE_REWARD_CONFIG, referralCohortCeiling })).toThrow();
    }
  });

  it('referralTier picks the step for a position and throws below 1', () => {
    expect(
      [1, 3, 4, 10, 11, 500].map((position) => referralTier(position, SCIENCE_REWARD_CONFIG).fromPosition),
    ).toEqual([1, 1, 4, 4, 11, 11]);
    expect(() => referralTier(0, SCIENCE_REWARD_CONFIG)).toThrow();
    expect(() => referralTier(1.5, SCIENCE_REWARD_CONFIG)).toThrow();
  });

  it('referralPriceFor refuses a malformed cohort month', () => {
    expect(() => referralPriceFor('community_referral_activation', 1, '2026-13')).toThrow();
    expect(() => referralPriceFor('community_referral_activation', 1, '2026-06-01')).toThrow();
    expect(referralPriceFor('community_referral_retention', 4, '2026-06')).toEqual({ points: 10, configVersion: 1 });
  });
});

describe('price versions', () => {
  it('a version 2 from mid-January prices February cohorts only, and config_version is stored', () => {
    const versions: ContributionPriceVersion[] = [
      CONTRIBUTION_PRICE_VERSIONS[0],
      {
        version: 2,
        from: new Date('2026-01-15T00:00:00Z'),
        config: {
          ...SCIENCE_REWARD_CONFIG,
          referralTiers: [{ fromPosition: 1, activationPoints: 12, retentionPoints: 24 }],
        },
      },
    ];
    // A January invitee who signed up after version 2 started still gets version 1.
    const january = referral({ referredUserId: 'jan', signedUpAt: new Date('2026-01-20T12:00:00Z'), retained: true });
    const february = referral({ referredUserId: 'feb', signedUpAt: new Date('2026-02-02T12:00:00Z'), retained: true });
    const rows = planReferralRows({
      referrals: [january, february],
      referralCutoff: LATE_CUTOFF,
      priceVersions: versions,
    });
    expect(rows.map((row) => [row.sourceId, row.kind, row.points, row.configVersion])).toEqual([
      ['feb', 'community_referral_activation', 12, 2],
      ['jan', 'community_referral_activation', 10, 1],
      ['feb', 'community_referral_retention', 24, 2],
      ['jan', 'community_referral_retention', 20, 1],
    ]);
  });
});

describe('decision 6 support', () => {
  it('a terminal 0-point tier from position 31 writes nothing from invitee 31 on; they keep their positions', () => {
    const terminal = only({
      referralTiers: [...SCIENCE_TIERS, { fromPosition: 31, activationPoints: 0, retentionPoints: 0 }],
    });
    const cohort = invitees(33);
    const rows = planReferralRows({ referrals: cohort, referralCutoff: LATE_CUTOFF, priceVersions: terminal });
    const paid = new Set(rows.map((row) => row.sourceId));
    expect(paid.size).toBe(30);
    expect(['inviter-30', 'inviter-31', 'inviter-32'].some((id) => paid.has(id))).toBe(false);
    // A veto on invitee 1 moves invitee 31 up to position 30, which still pays.
    const vetoed = planReferralRows({
      referrals: cohort,
      referralCutoff: LATE_CUTOFF,
      priceVersions: terminal,
      overrides: [{ userId: 'inviter', kind: 'community_referral_activation', sourceId: 'inviter-00' }],
    });
    expect(vetoed.filter((row) => row.sourceId === 'inviter-30').map((row) => row.points)).toEqual([2, 5]);
  });

  it('a ceiling trims the crossing row and drops later ones, in position order', () => {
    // Invitee 1 never comes back: 10 + 30 + 30 + 15 × 7 + 7 + 7 = 189 after 12, then 2 + 5 crosses 195.
    const cohort = invitees(14).map((invitee, index) => (index === 0 ? { ...invitee, retained: false } : invitee));
    const capped = planReferralRows({
      referrals: cohort,
      referralCutoff: LATE_CUTOFF,
      priceVersions: only({ referralCohortCeiling: 195 }),
    });
    expect(pointsOf(capped)).toBe(195);
    expect(
      inPositionOrder(capped)
        .slice(-3)
        .map((row) => [row.sourceId, row.kind, row.points]),
    ).toEqual([
      ['inviter-11', 'community_referral_retention', 5],
      ['inviter-12', 'community_referral_activation', 2],
      ['inviter-12', 'community_referral_retention', 4],
    ]);
    expect(capped.some((row) => row.sourceId === 'inviter-13')).toBe(false);
  });

  it('the ceiling counts the whole cohort, so advancing the cutoff never reprices a written row', () => {
    const versions = only({ referralCohortCeiling: 100 });
    const cohort = invitees(6);
    const early = planReferralRows({ referrals: cohort, referralCutoff: daysAfter(NOON, 8), priceVersions: versions });
    const late = planReferralRows({ referrals: cohort, referralCutoff: LATE_CUTOFF, priceVersions: versions });
    expect(late).toEqual(expect.arrayContaining(early));
    expect(pointsOf(late)).toBe(100);
  });

  it('with a ceiling, plan(all) still equals the union of the cohort plans', () => {
    const versions = only({ referralCohortCeiling: 100 });
    const facts = [...invitees(8), ...invitees(6, daysAfter(NOON, 30)), ...invitees(5, NOON, 'other')];
    const all = planReferralRows({ referrals: facts, referralCutoff: LATE_CUTOFF, priceVersions: versions });
    const scoped = [
      ['inviter', '2026-06'],
      ['inviter', '2026-07'],
      ['other', '2026-06'],
    ].flatMap(([userId, month]) =>
      planReferralRows(
        { referrals: facts, referralCutoff: LATE_CUTOFF, priceVersions: versions },
        { earnerBuckets: new Set([earnerBucketKey(userId, month)]) },
      ),
    );
    expect(sortRows(scoped)).toEqual(all);
  });
});

describe('display helpers', () => {
  it('the taper copy reads full 3, half 7, and the first tier’s 10 and 20', () => {
    expect(referralTaperCopy(SCIENCE_REWARD_CONFIG)).toEqual({ activation: 10, retention: 20, full: 3, half: 7 });
    expect(referralTaperCopy({ ...SCIENCE_REWARD_CONFIG, referralTiers: [SCIENCE_TIERS[0]] })).toEqual({
      activation: 10,
      retention: 20,
      full: null,
      half: null,
    });
  });

  it('progress is loud only for an activation row earned inside the window before the cutoff', () => {
    const cutoff = new Date('2026-07-01T10:00:00Z');
    const windowStart = new Date(cutoff.getTime() - REFERRAL_ALERT_WINDOW_HOURS * 3_600_000);
    const activation = (earnedAt: Date) => ({ kind: 'community_referral_activation' as const, earnedAt });
    expect(isLoudReferralProgress([activation(cutoff)], cutoff)).toBe(true);
    expect(isLoudReferralProgress([activation(minutesAfter(windowStart, 1))], cutoff)).toBe(true);
    expect(isLoudReferralProgress([activation(windowStart)], cutoff)).toBe(false);
    expect(isLoudReferralProgress([{ kind: 'community_referral_retention', earnedAt: cutoff }], cutoff)).toBe(false);
    expect(isLoudReferralProgress([activation(cutoff)], null)).toBe(false);
    expect(isLoudReferralProgress([], cutoff)).toBe(false);
  });
});
