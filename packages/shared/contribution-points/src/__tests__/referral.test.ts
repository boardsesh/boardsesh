import { describe, expect, it } from 'vitest';
import { earnerBucketKey } from '../planners/facts';
import { planReferralRows } from '../planners/referral';
import type { ReferralFact } from '../types';
import { daysAfter, minutesAfter, NOON, pointsOf, referral, rowsOf } from './fixtures';

/** Far enough ahead that every window has closed. */
const LATE_CUTOFF = new Date('2027-06-01T00:00:00Z');

const plan = (referrals: ReferralFact[], referralCutoff: Date | null = LATE_CUTOFF, overrides = {}) =>
  planReferralRows({ referrals, referralCutoff, ...overrides });

/** Six invitees signed up a minute apart in June, activated and retained as the flags say. */
function cohort(flags: { activated: boolean; retained: boolean }[]): ReferralFact[] {
  return flags.map((flag, index) =>
    referral({ referredUserId: `invitee-${index}`, signedUpAt: minutesAfter(NOON, index), ...flag }),
  );
}

describe('cohort slots (model.py:315-344)', () => {
  it('the science fixture: slots go to invitees 0, 2, 4 with retention 20, 20, 0 (test_model.py:147-162)', () => {
    const rows = plan(
      cohort([
        { activated: true, retained: true },
        { activated: false, retained: false },
        { activated: true, retained: true },
        { activated: false, retained: false },
        { activated: true, retained: false },
        { activated: true, retained: true },
      ]),
    );
    expect(rowsOf(rows, 'inviter', 'community_referral_activation').map((row) => row.sourceId)).toEqual([
      'invitee-0',
      'invitee-2',
      'invitee-4',
    ]);
    expect(rowsOf(rows, 'inviter', 'community_referral_retention').map((row) => row.sourceId)).toEqual([
      'invitee-0',
      'invitee-2',
    ]);
    expect(rowsOf(rows, 'inviter').every((row) => row.bucket === '2026-06' && row.boardId === null)).toBe(true);
  });

  it('pays 10 at signup + 7 days and 20 at signup + 28 days', () => {
    const rows = plan([referral({ retained: true })]);
    expect(rows).toEqual([
      expect.objectContaining({ kind: 'community_referral_activation', points: 10, earnedAt: daysAfter(NOON, 7) }),
      expect.objectContaining({ kind: 'community_referral_retention', points: 20, earnedAt: daysAfter(NOON, 28) }),
    ]);
  });

  it('pays with no signup floor: one invitee is enough (the floor is display only)', () => {
    expect(pointsOf(plan([referral({ retained: true })]))).toBe(30);
  });

  it('a later month is a new cohort, so milestones stack: 120 across two cohorts', () => {
    const june = cohort(Array(3).fill({ activated: true, retained: true }));
    const july = [referral({ referredUserId: 'july', signedUpAt: daysAfter(NOON, 30), retained: true })];
    const rows = plan([...june, ...july]);
    expect(pointsOf(rows)).toBe(120);
    expect(new Set(rows.map((row) => row.bucket))).toEqual(new Set(['2026-06', '2026-07']));
  });

  it('excluded and self referrals never count, and an exclusion frees the slot', () => {
    const invitees = cohort(Array(4).fill({ activated: true, retained: false }));
    invitees[0] = { ...invitees[0], excluded: true };
    invitees.push(referral({ referredUserId: 'inviter', referrerId: 'inviter', signedUpAt: minutesAfter(NOON, -10) }));
    expect(plan(invitees).map((row) => row.sourceId)).toEqual(['invitee-1', 'invitee-2', 'invitee-3']);
  });
});

describe('cutoff and vetoes', () => {
  it('writes nothing past the stored cutoff, and nothing with no cutoff', () => {
    expect(plan([referral({ retained: true })], null)).toEqual([]);
    expect(plan([referral({ retained: true })], daysAfter(NOON, 7)).map((row) => row.kind)).toEqual([
      'community_referral_activation',
    ]);
    expect(plan([referral({ retained: true })], daysAfter(NOON, 6))).toEqual([]);
  });

  it('advancing the cutoff only adds rows: a waiting slot holder keeps its slot', () => {
    const invitees = cohort(Array(4).fill({ activated: true, retained: true }));
    const cutoffs = [daysAfter(NOON, 7), minutesAfter(daysAfter(NOON, 7), 2), daysAfter(NOON, 28), LATE_CUTOFF];
    const plans = cutoffs.map((cutoff) => plan(invitees, cutoff).map((row) => `${row.kind}:${row.sourceId}`));
    plans.slice(1).forEach((later, index) => expect(later).toEqual(expect.arrayContaining(plans[index])));
    expect(plans[0]).toEqual(['community_referral_activation:invitee-0']);
    expect(plans[3]).toHaveLength(6);
  });

  it('an activation veto frees the slot; a retention veto drops only that row', () => {
    const invitees = cohort(Array(4).fill({ activated: true, retained: true }));
    const activationVeto = plan(invitees, LATE_CUTOFF, {
      overrides: [{ userId: 'inviter', kind: 'community_referral_activation', sourceId: 'invitee-0' }],
    });
    expect(rowsOf(activationVeto, 'inviter', 'community_referral_activation').map((row) => row.sourceId)).toEqual([
      'invitee-1',
      'invitee-2',
      'invitee-3',
    ]);
    const retentionVeto = plan(invitees, LATE_CUTOFF, {
      overrides: [{ userId: 'inviter', kind: 'community_referral_retention', sourceId: 'invitee-0' }],
    });
    expect(rowsOf(retentionVeto, 'inviter', 'community_referral_retention').map((row) => row.sourceId)).toEqual([
      'invitee-1',
      'invitee-2',
    ]);
  });

  it('plans only the requested (inviter, month) cohorts', () => {
    const rows = plan(
      [referral(), referral({ referredUserId: 'july', signedUpAt: daysAfter(NOON, 30) })],
      LATE_CUTOFF,
      {},
    );
    const scoped = planReferralRows(
      {
        referrals: [referral(), referral({ referredUserId: 'july', signedUpAt: daysAfter(NOON, 30) })],
        referralCutoff: LATE_CUTOFF,
      },
      { earnerBuckets: new Set([earnerBucketKey('inviter', '2026-07')]) },
    );
    expect(scoped).toEqual(rows.filter((row) => row.bucket === '2026-07'));
  });
});
