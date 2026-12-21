import { describe, expect, it } from 'vitest';
import { REFERRAL_MONTHLY_CAP } from '../guards';
import { planReferralRows, type ReferralFacts, type ReferralInviteeRow } from '../planners/referral';
import type { ReferralFact } from '../types';
import { account, ACCOUNTS_CREATED_AT, climb, daysAfter, NOON } from './fixtures';

const INVITER = 'inviter';

function referral(referredUserId: string, signedUpAt: Date = daysAfter(ACCOUNTS_CREATED_AT, 1)): ReferralFact {
  return { referredUserId, referrerId: INVITER, signedUpAt, excluded: false };
}

/** Five counted signups: `invitee` plus four quiet ones. */
const fiveSignups = (): ReferralFact[] => [
  referral('invitee'),
  ...['q1', 'q2', 'q3', 'q4'].map((userId) => referral(userId)),
];

function helpRow(earnedAt: Date, overrides: Partial<ReferralInviteeRow> = {}): ReferralInviteeRow {
  return {
    userId: 'invitee',
    kind: 'help_rating',
    category: 'help',
    actorId: 'invitee',
    boardType: 'kilter',
    climbUuid: 'climb-a',
    earnedAt,
    sourceId: `kilter:climb-a:${earnedAt.getTime()}`,
    ...overrides,
  };
}

/** Three qualifying rows on two server days; the third completes vesting at NOON + 1 day. */
const vestingRows = () => [helpRow(NOON), helpRow(daysAfter(NOON, 0.01)), helpRow(daysAfter(NOON, 1))];

function referralFacts(overrides: Partial<ReferralFacts> = {}): ReferralFacts {
  return {
    accounts: [account(INVITER)],
    referrals: fiveSignups(),
    inviteeRows: vestingRows(),
    climbs: [climb()],
    ...overrides,
  };
}

describe('community_referral vesting', () => {
  it('vests 10 points at the invitee’s 3rd qualifying row once rows span 2 server days', () => {
    const [row] = planReferralRows(referralFacts());
    expect(row).toMatchObject({
      userId: INVITER,
      actorId: 'invitee',
      kind: 'community_referral',
      category: 'community',
      sourceType: 'referral',
      sourceId: 'invitee',
      points: 10,
      earnedAt: daysAfter(NOON, 1),
      boardType: null,
      climbUuid: null,
      tickUuid: null,
    });
  });

  it('3 rows on one day, or 2 rows on two days, do not vest', () => {
    const oneDay = [helpRow(NOON), helpRow(daysAfter(NOON, 0.01)), helpRow(daysAfter(NOON, 0.02))];
    expect(planReferralRows(referralFacts({ inviteeRows: oneDay }))).toEqual([]);
    expect(planReferralRows(referralFacts({ inviteeRows: [helpRow(NOON), helpRow(daysAfter(NOON, 1))] }))).toEqual([]);
  });

  it('rows on the inviter’s work never qualify', () => {
    const inviterClimb = climb({ climbUuid: 'inviter-climb', setterId: INVITER });
    const onInviterClimb = helpRow(daysAfter(NOON, 1), {
      climbUuid: 'inviter-climb',
      sourceId: 'kilter:inviter-climb:40',
    });
    const inviterSentInviteesClimb = helpRow(daysAfter(NOON, 1), {
      kind: 'setting_send',
      category: 'setting',
      actorId: INVITER,
      sourceId: 'x',
    });
    const base = vestingRows().slice(0, 2);
    expect(
      planReferralRows(referralFacts({ inviteeRows: [...base, onInviterClimb], climbs: [climb(), inviterClimb] })),
    ).toEqual([]);
    expect(planReferralRows(referralFacts({ inviteeRows: [...base, inviterSentInviteesClimb] }))).toEqual([]);
  });

  it('community rows never qualify', () => {
    const communityRow = helpRow(daysAfter(NOON, 1), { kind: 'community_referral', category: 'community' });
    expect(planReferralRows(referralFacts({ inviteeRows: [...vestingRows().slice(0, 2), communityRow] }))).toEqual([]);
  });
});

describe('referral floor and deferral', () => {
  it('nothing vests below 5 counted signups, and an excluded signup does not count', () => {
    expect(planReferralRows(referralFacts({ referrals: fiveSignups().slice(0, 4) }))).toEqual([]);
    const withExcluded = fiveSignups().map((signup, index) => (index === 4 ? { ...signup, excluded: true } : signup));
    expect(planReferralRows(referralFacts({ referrals: withExcluded }))).toEqual([]);
  });

  it('an excluded invitee earns nothing even above the floor', () => {
    const referrals = [
      ...fiveSignups().map((signup) => (signup.referredUserId === 'invitee' ? { ...signup, excluded: true } : signup)),
      referral('q5'),
    ];
    expect(planReferralRows(referralFacts({ referrals }))).toEqual([]);
  });

  it('defers earned_at to the 5th counted signup instead of losing the row', () => {
    const fifthAt = daysAfter(NOON, 10);
    const referrals = [...fiveSignups().slice(0, 4), referral('q9', fifthAt)];
    const [row] = planReferralRows(referralFacts({ referrals }));
    expect(row.earnedAt).toEqual(fifthAt);
  });

  it('defers earned_at to 14 days after the inviter joined (shared age gate)', () => {
    const inviterJoined = daysAfter(NOON, -2);
    const [row] = planReferralRows(referralFacts({ accounts: [account(INVITER, inviterJoined)] }));
    expect(row.earnedAt).toEqual(daysAfter(inviterJoined, 14));
  });

  it('a deleted inviter account plans nothing', () => {
    expect(planReferralRows(referralFacts({ accounts: [] }))).toEqual([]);
  });
});

describe('referral caps and vetoes', () => {
  it('vests at most 10 referral rows per inviter per server UTC month', () => {
    const invitees = Array.from(
      { length: REFERRAL_MONTHLY_CAP + 1 },
      (_, index) => `invitee-${String(index).padStart(2, '0')}`,
    );
    const inviteeRows = invitees.flatMap((userId) => vestingRows().map((row) => ({ ...row, userId })));
    const rows = planReferralRows(
      referralFacts({ referrals: invitees.map((userId) => referral(userId)), inviteeRows }),
    );
    expect(rows).toHaveLength(REFERRAL_MONTHLY_CAP);
    expect(rows.map((row) => row.sourceId)).not.toContain('invitee-10');
  });

  it('a replan covers the whole inviter, so a sibling moving under the cap is planned too', () => {
    const invitees = Array.from(
      { length: REFERRAL_MONTHLY_CAP + 1 },
      (_, index) => `invitee-${String(index).padStart(2, '0')}`,
    );
    const referrals = invitees.map((userId) => referral(userId));
    const rowsWithout = (droppedUserId: string) =>
      invitees
        .filter((userId) => userId !== droppedUserId)
        .flatMap((userId) => vestingRows().map((row) => ({ ...row, userId })));
    const facts = referralFacts({ referrals, inviteeRows: rowsWithout('invitee-00') });
    const scoped = planReferralRows(facts, { inviterIds: new Set([INVITER]) });
    expect(scoped).toEqual(planReferralRows(facts));
    expect(scoped.map((row) => row.sourceId)).toContain('invitee-10');
    expect(planReferralRows(facts, { inviterIds: new Set(['someone-else']) })).toEqual([]);
  });

  it('an admin veto keeps the row out', () => {
    const overrides = [{ userId: INVITER, kind: 'community_referral' as const, sourceId: 'invitee' }];
    expect(planReferralRows(referralFacts({ overrides }))).toEqual([]);
  });
});
