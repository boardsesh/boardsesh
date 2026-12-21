import { describe, expect, it } from 'vitest';
import { diffRows } from '../diff';
import { earnerBucketKey, sortRows } from '../planners/facts';
import { planReferralRows, rankReferralCohort } from '../planners/referral';
import { REFERRAL_INVITER_BLOCK_SOURCE_ID, referralCohortBlockSourceId } from '../referral-blocks';
import type { ReferralKind } from '../kinds';
import type { ContributionOverride, ReferralFact } from '../types';
import { daysAfter, minutesAfter, NOON, pointsOf, referral, rowsOf } from './fixtures';
import { existing } from './ledger';

/** Far enough ahead that every window has closed. */
const LATE_CUTOFF = new Date('2027-06-01T00:00:00Z');

const plan = (
  referrals: readonly ReferralFact[],
  referralCutoff: Date | null = LATE_CUTOFF,
  overrides: readonly ContributionOverride[] = [],
) => planReferralRows({ referrals, referralCutoff, overrides });

/** Invitees `invitee-00`… signed up a minute apart in June 2026, activated and retained as the flags say. */
function cohort(flags: readonly { activated: boolean; retained: boolean }[]): ReferralFact[] {
  return flags.map((flag, index) =>
    referral({
      referredUserId: `invitee-${String(index).padStart(2, '0')}`,
      signedUpAt: minutesAfter(NOON, index),
      ...flag,
    }),
  );
}

const ACTIVE = { activated: true, retained: false };
const RETAINED = { activated: true, retained: true };
const IDLE = { activated: false, retained: false };

/** Points per invitee, in invite order, for one kind. */
const pointsByInvitee = (rows: ReturnType<typeof plan>, kind: ReferralKind) =>
  rows
    .filter((row) => row.kind === kind)
    .sort((left, right) => left.sourceId.localeCompare(right.sourceId))
    .map((row) => row.points);

const veto = (kind: ContributionOverride['kind'], sourceId: string): ContributionOverride => ({
  userId: 'inviter',
  kind,
  sourceId,
});

describe('tier boundaries (D12)', () => {
  it('12 activated invitees earn 10, 10, 10, 5 × 7, 2, 2: 69 for activation', () => {
    const rows = plan(cohort(Array(12).fill(ACTIVE)));
    expect(pointsByInvitee(rows, 'community_referral_activation')).toEqual([10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 2, 2]);
    expect(pointsOf(rows)).toBe(69);
  });

  it('retention follows the same tiers at the same positions: 20 × 3, 10 × 7, 5 × 2', () => {
    const rows = plan(cohort(Array(12).fill(RETAINED)));
    expect(pointsByInvitee(rows, 'community_referral_retention')).toEqual([
      20, 20, 20, 10, 10, 10, 10, 10, 10, 10, 5, 5,
    ]);
  });

  it('pays activation at signup + 7 days and retention at signup + 28 days, with version 1 and the month bucket', () => {
    expect(plan([referral({ retained: true })])).toEqual([
      expect.objectContaining({
        kind: 'community_referral_activation',
        points: 10,
        earnedAt: daysAfter(NOON, 7),
        bucket: '2026-06',
        configVersion: 1,
        userId: 'inviter',
        actorId: 'invitee',
        sourceId: 'invitee',
        boardId: null,
      }),
      expect.objectContaining({ kind: 'community_referral_retention', points: 20, earnedAt: daysAfter(NOON, 28) }),
    ]);
  });
});

describe('ranking', () => {
  it('invitees who never activated take no position', () => {
    const ranked = rankReferralCohort(cohort([IDLE, ACTIVE, IDLE, ACTIVE, ACTIVE, ACTIVE]), new Set());
    expect(ranked.map(({ referral: invitee, position }) => [invitee.referredUserId, position])).toEqual([
      ['invitee-01', 1],
      ['invitee-03', 2],
      ['invitee-04', 3],
      ['invitee-05', 4],
    ]);
  });

  it('a signedUpAt tie is broken by referred id, whatever the input order', () => {
    const tied = ['zed', 'amy', 'kim', 'bob'].map((id) => referral({ referredUserId: id }));
    expect(rankReferralCohort(tied, new Set()).map(({ referral: invitee }) => invitee.referredUserId)).toEqual([
      'amy',
      'bob',
      'kim',
      'zed',
    ]);
    expect(plan(tied)).toEqual(plan([...tied].reverse()));
    expect(rowsOf(plan(tied), 'inviter').find((row) => row.sourceId === 'zed')?.points).toBe(5);
  });

  it('excluded and self referrals never count', () => {
    const invitees = [
      referral({ referredUserId: 'inviter', referrerId: 'inviter', signedUpAt: minutesAfter(NOON, -10) }),
      referral({ referredUserId: 'excluded', excluded: true, signedUpAt: minutesAfter(NOON, -5) }),
      ...cohort(Array(3).fill(ACTIVE)),
    ];
    expect(plan(invitees).map((row) => row.sourceId)).toEqual(['invitee-00', 'invitee-01', 'invitee-02']);
  });

  it('an excluded or self-referred invitee earns no retention row either, even when retained', () => {
    expect(plan([referral({ excluded: true, retained: true })])).toEqual([]);
    expect(plan([referral({ referredUserId: 'inviter', referrerId: 'inviter', retained: true })])).toEqual([]);
  });

  it("a veto filed under another inviter for the same invitee id leaves this inviter's plan unchanged", () => {
    const invitees = cohort(Array(4).fill(RETAINED));
    const elsewhere = (kind: ContributionOverride['kind']) => ({ ...veto(kind, 'invitee-00'), userId: 'other' });
    expect(
      plan(invitees, LATE_CUTOFF, [
        elsewhere('community_referral_activation'),
        elsewhere('community_referral_retention'),
      ]),
    ).toEqual(plan(invitees));
  });
});

describe('removals free a position', () => {
  const four = cohort(Array(4).fill(ACTIVE));
  const before = plan(four);

  it.each([
    ['an activation veto', () => plan(four, LATE_CUTOFF, [veto('community_referral_activation', 'invitee-00')])],
    ['an exclusion', () => plan([{ ...four[0], excluded: true }, ...four.slice(1)])],
  ])('%s: invitee 4 moves up and earns 10, superseding its 5', (_, after) => {
    const rows = after();
    expect(rows.map((row) => [row.sourceId, row.points])).toEqual([
      ['invitee-01', 10],
      ['invitee-02', 10],
      ['invitee-03', 10],
    ]);
    const ledger = before.map((row, index) => existing(index + 1, row));
    const diff = diffRows(rows, ledger, []);
    expect(diff.supersede).toEqual([4]);
    expect(diff.revoke.map((revocation) => revocation.id)).toEqual([1]);
    expect(diff.insert).toEqual([expect.objectContaining({ sourceId: 'invitee-03', points: 10 })]);
  });

  it('a retention-only veto drops that row and keeps the position', () => {
    const rows = plan(cohort(Array(4).fill(RETAINED)), LATE_CUTOFF, [
      veto('community_referral_retention', 'invitee-00'),
    ]);
    expect(pointsByInvitee(rows, 'community_referral_activation')).toEqual([10, 10, 10, 5]);
    expect(rowsOf(rows, 'inviter', 'community_referral_retention').map((row) => [row.sourceId, row.points])).toEqual([
      ['invitee-01', 20],
      ['invitee-02', 20],
      ['invitee-03', 10],
    ]);
  });

  it('an activation veto also takes the retention row', () => {
    const rows = plan([referral({ retained: true })], LATE_CUTOFF, [veto('community_referral_activation', 'invitee')]);
    expect(rows).toEqual([]);
  });

  it('a month block covers every invite of that month, including one it never named, and frees no position', () => {
    const june = cohort([ACTIVE, ACTIVE, ACTIVE, ACTIVE]);
    const july = referral({ referredUserId: 'july', signedUpAt: daysAfter(NOON, 30), activated: true });
    const rows = plan([...june, july], LATE_CUTOFF, [
      veto('community_referral_activation', referralCohortBlockSourceId('2026-06')),
    ]);
    expect(rows.map((row) => [row.sourceId, row.points])).toEqual([['july', 10]]);
  });

  it("an inviter block covers every invite of every month; another inviter's block changes nothing", () => {
    const invites = [
      ...cohort([RETAINED, ACTIVE]),
      referral({ referredUserId: 'july', signedUpAt: daysAfter(NOON, 30) }),
    ];
    const block = veto('community_referral_activation', REFERRAL_INVITER_BLOCK_SOURCE_ID);
    expect(plan(invites, LATE_CUTOFF, [block])).toEqual([]);
    expect(plan(invites, LATE_CUTOFF, [{ ...block, userId: 'other' }])).toEqual(plan(invites));
  });

  it('a block filed under the retention kind is not a block', () => {
    const rows = plan(cohort([ACTIVE]), LATE_CUTOFF, [
      veto('community_referral_retention', REFERRAL_INVITER_BLOCK_SOURCE_ID),
    ]);
    expect(rows).toHaveLength(1);
  });
});

describe('cutoff', () => {
  const one = [referral({ retained: true })];

  it('a null cutoff writes nothing', () => {
    expect(plan(one, null)).toEqual([]);
  });

  it('between +7 d and +28 d only activation is written; each boundary is inclusive', () => {
    expect(plan(one, minutesAfter(daysAfter(NOON, 7), -1))).toEqual([]);
    expect(plan(one, daysAfter(NOON, 7)).map((row) => row.kind)).toEqual(['community_referral_activation']);
    expect(plan(one, daysAfter(NOON, 20)).map((row) => row.kind)).toEqual(['community_referral_activation']);
    expect(plan(one, daysAfter(NOON, 28)).map((row) => row.kind)).toEqual([
      'community_referral_activation',
      'community_referral_retention',
    ]);
  });

  it('positions do not depend on the cutoff: a written row never changes as the cutoff advances', () => {
    const invitees = cohort(Array(5).fill(RETAINED));
    const atFourth = plan(invitees, daysAfter(minutesAfter(NOON, 3), 7));
    expect(atFourth.map((row) => [row.sourceId, row.points])).toEqual([
      ['invitee-00', 10],
      ['invitee-01', 10],
      ['invitee-02', 10],
      ['invitee-03', 5],
    ]);
    const later = plan(invitees);
    expect(later).toEqual(expect.arrayContaining(atFourth));
    expect(later).toHaveLength(10);
  });
});

describe('month cohorts', () => {
  it('2026-01-31T23:59:59Z is a January signup', () => {
    const rows = plan([referral({ signedUpAt: new Date('2026-01-31T23:59:59Z') })]);
    expect(rows.map((row) => row.bucket)).toEqual(['2026-01']);
  });

  it('three invitees in January and three in February all earn full points', () => {
    const january = [0, 1, 2].map((index) =>
      referral({ referredUserId: `jan-${index}`, signedUpAt: new Date(`2026-01-2${index}T12:00:00Z`) }),
    );
    const february = [0, 1, 2].map((index) =>
      referral({ referredUserId: `feb-${index}`, signedUpAt: new Date(`2026-02-0${index + 1}T12:00:00Z`) }),
    );
    const rows = plan([...january, ...february]);
    expect(rows.map((row) => row.points)).toEqual([10, 10, 10, 10, 10, 10]);
    expect(new Set(rows.map((row) => row.bucket))).toEqual(new Set(['2026-01', '2026-02']));
  });
});

describe('signals', () => {
  it('retention without activation earns nothing', () => {
    expect(plan([referral({ activated: false, retained: true })])).toEqual([]);
  });

  it('a late activation of an earlier invitee moves invitee 4 to position 4: same identity, new points', () => {
    const invitees = cohort([IDLE, ACTIVE, ACTIVE, ACTIVE]);
    const before = plan(invitees);
    expect(before.find((row) => row.sourceId === 'invitee-03')?.points).toBe(10);
    const after = plan([{ ...invitees[0], activated: true }, ...invitees.slice(1)]);
    const moved = after.find((row) => row.sourceId === 'invitee-03');
    expect(moved).toMatchObject({ kind: 'community_referral_activation', userId: 'inviter', points: 5 });
    const diff = diffRows(
      after,
      before.map((row, index) => existing(index + 1, row)),
      [],
    );
    expect(diff.supersede).toEqual([3]);
    expect(diff.insert.map((row) => [row.sourceId, row.points])).toEqual([
      ['invitee-00', 10],
      ['invitee-03', 5],
    ]);
  });
});

describe('science fixtures, ported (D12)', () => {
  it('test_model.py:147-162: activated invitees 0, 2, 4, 5 take positions 1-4, so invitee 5 now earns too', () => {
    // The science's cap of 3 gave slots [0, 2, 4] and retention [20, 20, 0]. Under the
    // taper (D12) invitee 5 is position 4 and earns the second tier: 5 and 10.
    const rows = plan(cohort([RETAINED, IDLE, RETAINED, IDLE, ACTIVE, RETAINED]));
    expect(rowsOf(rows, 'inviter', 'community_referral_activation').map((row) => [row.sourceId, row.points])).toEqual([
      ['invitee-00', 10],
      ['invitee-02', 10],
      ['invitee-04', 10],
      ['invitee-05', 5],
    ]);
    expect(rowsOf(rows, 'inviter', 'community_referral_retention').map((row) => [row.sourceId, row.points])).toEqual([
      ['invitee-00', 20],
      ['invitee-02', 20],
      ['invitee-05', 10],
    ]);
  });

  it('test_model.py:143-144: 120 across two cohorts, unchanged by the taper', () => {
    const june = cohort(Array(3).fill(RETAINED));
    const july = [referral({ referredUserId: 'july', signedUpAt: daysAfter(NOON, 30), retained: true })];
    expect(pointsOf(plan([...june, ...july]))).toBe(120);
  });

  it('pays with no signup floor: one invitee is enough (the floor is display only)', () => {
    expect(pointsOf(plan([referral({ retained: true })]))).toBe(30);
  });
});

describe('scoping', () => {
  it('plan(all) equals the union of plan(each cohort scope)', () => {
    const invitees = [
      ...cohort(Array(5).fill(RETAINED)),
      referral({ referredUserId: 'july', signedUpAt: daysAfter(NOON, 30), retained: true }),
      referral({ referredUserId: 'other-0', referrerId: 'other', retained: true }),
      referral({ referredUserId: 'other-1', referrerId: 'other', signedUpAt: daysAfter(NOON, -20) }),
    ];
    const all = plan(invitees);
    const scopes = [
      ['inviter', '2026-06'],
      ['inviter', '2026-07'],
      ['other', '2026-06'],
      ['other', '2026-05'],
    ].map(([userId, month]) =>
      planReferralRows(
        { referrals: invitees, referralCutoff: LATE_CUTOFF },
        { earnerBuckets: new Set([earnerBucketKey(userId, month)]) },
      ),
    );
    expect(scopes.every((rows) => rows.length > 0)).toBe(true);
    expect(sortRows(scopes.flat())).toEqual(all);
  });
});
