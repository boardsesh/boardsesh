import { describe, expect, it } from 'vitest';
import {
  buildHistoryGroups,
  buildHistorySections,
  groupHistorySections,
  historyCopyKeyFor,
  historyReasonFor,
  LIFETIME_PERIOD,
  type HistoryLedgerRow,
} from '../history-model';

/** Thursday 3 December 2026; its ISO week starts Monday 30 November. */
const DEC_3 = new Date('2026-12-03T10:00:00Z');
const DEC_9 = new Date('2026-12-09T10:00:00Z');
const NOV_20 = new Date('2026-11-20T10:00:00Z');

function ledgerRow(overrides: Partial<HistoryLedgerRow> = {}): HistoryLedgerRow {
  return {
    kind: 'setting_early',
    sourceId: 'kilter:crimpy:sender-1',
    points: 3,
    earnedAt: DEC_3,
    revokedAt: null,
    revokeReason: null,
    boardType: 'kilter',
    climbUuid: 'crimpy',
    angle: 40,
    climbReadable: true,
    ...overrides,
  };
}

const showAll = { showReferrals: true };

describe('setting and beta group per climb', () => {
  it('three early senders on one climb are one "3 senders" row', () => {
    const rows = ['sender-1', 'sender-2', 'sender-3'].map((senderId) =>
      ledgerRow({ sourceId: `kilter:crimpy:${senderId}` }),
    );
    const [group] = buildHistoryGroups(rows, showAll);
    expect(group).toMatchObject({
      period: '2026-12-03',
      periodKind: 'day',
      kindGroup: 'settingEarly',
      climb: { boardType: 'kilter', climbUuid: 'crimpy' },
      angle: 40,
      count: 3,
      points: 9,
      copyKey: 'row.settingEarly',
    });
  });

  it('early and later senders, days, climbs and revocations split', () => {
    const groups = buildHistoryGroups(
      [
        ledgerRow(),
        ledgerRow({ kind: 'setting_later', points: 1, sourceId: 'kilter:crimpy:sender-20' }),
        ledgerRow({ earnedAt: DEC_9 }),
        ledgerRow({ climbUuid: 'slab', sourceId: 'kilter:slab:sender-1' }),
        ledgerRow({ sourceId: 'kilter:crimpy:sender-2', revokedAt: DEC_9, revokeReason: 'climb_hidden' }),
      ],
      showAll,
    );
    expect(groups).toHaveLength(5);
    expect(groups[0].period).toBe('2026-12-09');
  });

  it('the beta trio are three kind groups, each per climb', () => {
    const groups = buildHistoryGroups(
      [
        ledgerRow({ kind: 'help_beta_wanted', points: 30, sourceId: 'kilter:crimpy:instagram:A' }),
        ledgerRow({
          kind: 'help_beta_alternative',
          points: 10,
          climbUuid: 'slab',
          sourceId: 'kilter:slab:instagram:B',
        }),
      ],
      showAll,
    );
    expect(groups.map((group) => [group.kindGroup, group.copyKey, group.count])).toEqual([
      ['betaWanted', 'row.betaWanted', 1],
      ['betaAlternative', 'row.betaAlternative', 1],
    ]);
  });

  it('collapses setting revocations that land together: "Corrected · 14 senders"', () => {
    const rows = Array.from({ length: 14 }, (_, index) =>
      ledgerRow({ sourceId: `kilter:crimpy:sender-${index}`, revokedAt: DEC_9, revokeReason: 'corrected' }),
    );
    expect(buildHistoryGroups(rows, showAll)[0]).toMatchObject({
      count: 14,
      reason: 'corrected',
      copyKey: 'row.corrected',
    });
  });
});

describe('own climbing and ratings group across climbs', () => {
  it('a day of first sends is one row; strength is its own row', () => {
    const groups = buildHistoryGroups(
      ['a', 'b', 'c'].flatMap((climbUuid) => [
        ledgerRow({ kind: 'climb_first_send', points: 5, climbUuid, sourceId: `kilter:${climbUuid}` }),
        ledgerRow({ kind: 'climb_strength', points: 2, climbUuid, sourceId: `kilter:${climbUuid}` }),
      ]),
      showAll,
    );
    expect(groups.map((group) => [group.kindGroup, group.count, group.points, group.climb])).toEqual([
      ['firstSends', 3, 15, null],
      ['strength', 3, 6, null],
    ]);
  });

  it('active weeks group by the ISO week’s Monday', () => {
    const [group] = buildHistoryGroups(
      [ledgerRow({ kind: 'climb_participation', points: 5, sourceId: 'week:2026-W49', angle: 40 })],
      showAll,
    );
    expect(group).toMatchObject({
      kindGroup: 'activeWeek',
      period: '2026-11-30',
      periodKind: 'week',
      count: 1,
      copyKey: 'row.activeWeek',
    });
  });

  it('day and week groups in one month sort newest first, whatever the ledger order', () => {
    const firstSend = ledgerRow({ kind: 'climb_first_send', points: 5, earnedAt: new Date('2026-12-20T10:00:00Z') });
    const activeWeek = ledgerRow({
      kind: 'climb_participation',
      points: 5,
      sourceId: 'week:2026-W50',
      earnedAt: new Date('2026-12-08T10:00:00Z'),
    });
    for (const rows of [
      [firstSend, activeWeek],
      [activeWeek, firstSend],
    ]) {
      expect(buildHistoryGroups(rows, showAll).map((group) => [group.period, group.periodKind])).toEqual([
        ['2026-12-20', 'day'],
        ['2026-12-07', 'week'],
      ]);
    }
  });

  it('a day of ratings is one row per dimension, counted in climbs, scarce bonuses folded in', () => {
    const ratings = ['a', 'b', 'c', 'd'].map((climbUuid) =>
      ledgerRow({ kind: 'help_rating_quality', points: 2, climbUuid, sourceId: `kilter:${climbUuid}:40` }),
    );
    ratings.push(ledgerRow({ kind: 'help_rating_quality_scarce', points: 1, climbUuid: 'a', sourceId: 'kilter:a:40' }));
    ratings.push(ledgerRow({ kind: 'help_rating_grade', points: 2, climbUuid: 'a', sourceId: 'kilter:a:40' }));
    const groups = buildHistoryGroups(ratings, showAll);
    expect(groups.map((group) => [group.kindGroup, group.count, group.points])).toEqual([
      ['ratingQuality', 4, 9],
      ['ratingGrade', 1, 2],
    ]);
  });

  it('drops superseded rows; the live replacement shows', () => {
    const groups = buildHistoryGroups(
      [ledgerRow({ revokedAt: DEC_9, revokeReason: 'superseded' }), ledgerRow({ earnedAt: DEC_9 })],
      showAll,
    );
    expect(groups).toEqual([expect.objectContaining({ period: '2026-12-09', revoked: false })]);
  });
});

describe('unreadable climbs', () => {
  it('a climb back in someone’s drafts is "A climb", with no climb attached', () => {
    const rows = ['draft-1', 'draft-2'].map((climbUuid) =>
      ledgerRow({
        climbUuid,
        sourceId: `kilter:${climbUuid}:s`,
        climbReadable: false,
        revokedAt: DEC_9,
        revokeReason: 'climb_draft',
      }),
    );
    expect(buildHistoryGroups(rows, showAll)[0]).toMatchObject({
      climb: null,
      unreadableClimb: true,
      copyKey: 'row.unreadableClimb',
      reason: 'climbDraft',
      count: 2,
    });
  });

  it('a single unreadable rating climb is flagged; the row keeps its own copy', () => {
    const [group] = buildHistoryGroups(
      [ledgerRow({ kind: 'help_rating_grade', sourceId: 'kilter:x:40', climbReadable: false })],
      showAll,
    );
    expect(group).toMatchObject({ climb: null, unreadableClimb: true, copyKey: 'row.ratingGrade' });
  });
});

describe('revoke reasons', () => {
  it('another climber’s send deleted or made private always reads "Send removed"', () => {
    expect(historyReasonFor('setting_early', 'send_deleted')).toBe('sendRemoved');
    expect(historyReasonFor('setting_later', 'send_private')).toBe('sendRemoved');
  });

  it('your own climbing, ratings and beta keep the specific reason', () => {
    expect(historyReasonFor('climb_first_send', 'send_deleted')).toBe('sendDeleted');
    expect(historyReasonFor('help_rating_quality_scarce', 'send_private')).toBe('sendPrivate');
    expect(historyReasonFor('help_beta_first', 'video_removed')).toBe('videoRemoved');
    expect(historyReasonFor('setting_early', 'video_removed')).toBe('corrected');
  });

  it('the climb itself is named; invites always read "Invite no longer counts"', () => {
    expect(historyReasonFor('setting_early', 'climb_hidden')).toBe('climbHidden');
    expect(historyReasonFor('help_rating_grade', 'climb_draft')).toBe('climbDraft');
    expect(historyReasonFor('community_referral_retention', 'send_removed')).toBe('inviteRemoved');
    expect(historyReasonFor('community_referral_activation', 'invite_removed')).toBe('inviteRemoved');
    expect(historyReasonFor('setting_early', 'invite_removed')).toBe('inviteRemoved');
    expect(historyReasonFor('setting_early', null)).toBe('corrected');
  });
});

describe('referral rows', () => {
  const referralRow = (
    referredUserId: string,
    earnedAt: Date,
    kind: HistoryLedgerRow['kind'] = 'community_referral_activation',
  ) =>
    ledgerRow({ kind, sourceId: referredUserId, points: 10, earnedAt, boardType: null, climbUuid: null, angle: null });

  it('are lifetime groups, one per milestone across months, ahead of the newest month (owner decision 7)', () => {
    const groups = buildHistoryGroups(
      [
        referralRow('a', DEC_3),
        referralRow('b', DEC_9),
        referralRow('c', NOV_20),
        referralRow('a', DEC_9, 'community_referral_retention'),
        ledgerRow(),
      ],
      showAll,
    );
    expect(groups.map((group) => [group.period, group.periodKind, group.kindGroup])).toEqual([
      [LIFETIME_PERIOD, 'all', 'referralActivation'],
      [LIFETIME_PERIOD, 'all', 'referralRetention'],
      ['2026-12-03', 'day', 'settingEarly'],
    ]);
    expect(groups[0]).toMatchObject({ count: 3, points: 30, climb: null, copyKey: 'row.referralActivation' });
  });

  it('one taken-back group per kind reads "Invite no longer counts"; superseded rows stay hidden', () => {
    const groups = buildHistoryGroups(
      [
        referralRow('a', DEC_3),
        { ...referralRow('b', DEC_3), revokedAt: DEC_9, revokeReason: 'invite_removed' },
        { ...referralRow('c', NOV_20), revokedAt: DEC_9, revokeReason: 'corrected' },
        { ...referralRow('d', NOV_20), revokedAt: DEC_9, revokeReason: 'superseded' },
      ],
      showAll,
    );
    expect(groups.map((group) => [group.revoked, group.reason, group.count, group.points])).toEqual([
      [false, null, 1, 10],
      [true, 'inviteRemoved', 2, 20],
    ]);
  });

  it('stay out entirely below the 5-signup display floor', () => {
    expect(buildHistoryGroups([referralRow('a', DEC_3)], { showReferrals: false })).toEqual([]);
  });
});

describe('sections', () => {
  it('"All time" comes first, then months newest first', () => {
    const sections = buildHistorySections(
      [
        ledgerRow({ points: 12 }),
        ledgerRow({ earnedAt: NOV_20, points: 64 }),
        ledgerRow({ kind: 'community_referral_activation', sourceId: 'a', points: 10, earnedAt: NOV_20 }),
      ],
      showAll,
    );
    expect(sections.map((section) => [section.month, section.livePoints])).toEqual([
      [LIFETIME_PERIOD, 10],
      ['2026-12', 12],
      ['2026-11', 64],
    ]);
  });

  it('newest month first, with live points only', () => {
    const sections = buildHistorySections(
      [
        ledgerRow({ points: 12 }),
        ledgerRow({ sourceId: 'kilter:crimpy:sender-2', points: 5, revokedAt: DEC_9, revokeReason: 'send_removed' }),
        ledgerRow({ earnedAt: NOV_20, points: 64 }),
      ],
      showAll,
    );
    expect(sections.map((section) => [section.month, section.livePoints, section.groups.length])).toEqual([
      ['2026-12', 12, 2],
      ['2026-11', 64, 1],
    ]);
  });
});

describe('served groups', () => {
  it('joins one month split over two pages into one section', () => {
    const pageOne = [
      { period: LIFETIME_PERIOD, periodKind: 'all', points: 20, revoked: false },
      { period: '2026-12-09', periodKind: 'day', points: 12, revoked: false },
    ] as const;
    const pageTwo = [
      { period: '2026-12-02', periodKind: 'day', points: 5, revoked: true },
      { period: '2026-11-30', periodKind: 'week', points: 5, revoked: false },
      { period: '2026-11-20', periodKind: 'day', points: 64, revoked: false },
    ] as const;
    expect(
      groupHistorySections([...pageOne, ...pageTwo]).map((section) => [
        section.month,
        section.livePoints,
        section.groups.length,
      ]),
    ).toEqual([
      [LIFETIME_PERIOD, 20, 1],
      ['2026-12', 12, 2],
      ['2026-11', 69, 2],
    ]);
  });

  it('titles a served group the way the model titles its own', () => {
    const base = { kindGroup: 'settingEarly', revoked: false, reason: null, unreadableClimb: false } as const;
    expect(historyCopyKeyFor(base)).toBe('row.settingEarly');
    expect(historyCopyKeyFor({ ...base, unreadableClimb: true })).toBe('row.unreadableClimb');
    expect(historyCopyKeyFor({ ...base, revoked: true, reason: 'corrected' })).toBe('row.corrected');
    // Groups over several climbs, and invites, never read "A climb".
    expect(historyCopyKeyFor({ ...base, kindGroup: 'ratingQuality', unreadableClimb: true })).toBe('row.ratingQuality');
    expect(
      historyCopyKeyFor({ ...base, kindGroup: 'referralActivation', revoked: true, reason: 'inviteRemoved' }),
    ).toBe('row.referralActivation');
  });
});
