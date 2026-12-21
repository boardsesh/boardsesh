import { describe, expect, it } from 'vitest';
import { buildHistoryGroups, buildHistorySections, historyReasonFor, type HistoryLedgerRow } from '../history-model';

const DEC_3 = new Date('2026-12-03T10:00:00Z');
const DEC_9 = new Date('2026-12-09T10:00:00Z');
const NOV_20 = new Date('2026-11-20T10:00:00Z');

function ledgerRow(overrides: Partial<HistoryLedgerRow> = {}): HistoryLedgerRow {
  return {
    kind: 'setting_send',
    sourceId: 'kilter:crimpy:sender-1',
    points: 2,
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

describe('history grouping', () => {
  it('groups sends by (day, climb, kind): three senders on one climb are one "3 sends" row', () => {
    const rows = ['sender-1', 'sender-2', 'sender-3'].map((senderId) =>
      ledgerRow({ sourceId: `kilter:crimpy:${senderId}` }),
    );
    rows.push(ledgerRow({ kind: 'setting_early', points: 3 }), ledgerRow({ kind: 'setting_star', points: 2 }));
    const [group] = buildHistoryGroups(rows, showAll);
    expect(group).toMatchObject({
      period: '2026-12-03',
      periodKind: 'day',
      kindGroup: 'sends',
      climb: { boardType: 'kilter', climbUuid: 'crimpy' },
      angle: 40,
      count: 3,
      points: 11,
      revoked: false,
      reason: null,
      copyKey: 'row.sends',
    });
  });

  it('splits by day, climb, and live versus revoked', () => {
    const groups = buildHistoryGroups(
      [
        ledgerRow(),
        ledgerRow({ earnedAt: DEC_9 }),
        ledgerRow({ climbUuid: 'slab', sourceId: 'kilter:slab:sender-1' }),
        ledgerRow({ sourceId: 'kilter:crimpy:sender-2', revokedAt: DEC_9, revokeReason: 'climb_hidden' }),
      ],
      showAll,
    );
    expect(groups).toHaveLength(4);
    expect(groups[0].period).toBe('2026-12-09');
  });

  it('collapses one day of ratings across climbs: "Your stars on 4 climbs"', () => {
    const ratings = ['a', 'b', 'c', 'd'].flatMap((climbUuid) => [
      ledgerRow({ kind: 'help_rating', points: 1, climbUuid, sourceId: `kilter:${climbUuid}:40` }),
    ]);
    ratings.push(ledgerRow({ kind: 'help_rating_scarce', points: 1, climbUuid: 'a', sourceId: 'kilter:a:40' }));
    const [group] = buildHistoryGroups(ratings, showAll);
    expect(group).toMatchObject({ kindGroup: 'ratings', count: 4, points: 5, climb: null, copyKey: 'row.ratings' });
  });

  it('drops superseded rows; the live replacement shows', () => {
    const groups = buildHistoryGroups(
      [ledgerRow({ revokedAt: DEC_9, revokeReason: 'superseded' }), ledgerRow({ earnedAt: DEC_9 })],
      showAll,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ period: '2026-12-09', revoked: false });
  });

  it('collapses revocations that land together: "Corrected · 14 sends"', () => {
    const rows = Array.from({ length: 14 }, (_, index) =>
      ledgerRow({ sourceId: `kilter:crimpy:sender-${index}`, revokedAt: DEC_9, revokeReason: 'corrected' }),
    );
    const [group] = buildHistoryGroups(rows, showAll);
    expect(group).toMatchObject({ count: 14, revoked: true, reason: 'corrected', copyKey: 'row.corrected' });
  });
});

describe('unreadable climbs', () => {
  it('a climb back in someone’s drafts is "A climb", with no climb attached', () => {
    const rows = [
      ledgerRow({
        climbUuid: 'draft-1',
        sourceId: 'kilter:draft-1:s',
        climbReadable: false,
        revokedAt: DEC_9,
        revokeReason: 'climb_draft',
      }),
      ledgerRow({
        climbUuid: 'draft-2',
        sourceId: 'kilter:draft-2:s',
        climbReadable: false,
        revokedAt: DEC_9,
        revokeReason: 'climb_draft',
      }),
    ];
    const [group] = buildHistoryGroups(rows, showAll);
    expect(group).toMatchObject({
      climb: null,
      unreadableClimb: true,
      copyKey: 'row.unreadableClimb',
      reason: 'climbDraft',
      count: 2,
    });
  });

  it('a single unreadable rating climb is flagged so the view says "A climb"', () => {
    const [group] = buildHistoryGroups(
      [ledgerRow({ kind: 'help_rating', sourceId: 'kilter:x:40', climbReadable: false })],
      showAll,
    );
    expect(group).toMatchObject({ climb: null, unreadableClimb: true, copyKey: 'row.ratings' });
  });
});

describe('revoke reasons', () => {
  it('another climber’s send deleted or made private always reads "Send removed"', () => {
    expect(historyReasonFor('setting_send', 'send_deleted')).toBe('sendRemoved');
    expect(historyReasonFor('setting_star', 'send_private')).toBe('sendRemoved');
    expect(historyReasonFor('setting_early', 'send_removed')).toBe('sendRemoved');
  });

  it('your own send keeps its specific reason', () => {
    expect(historyReasonFor('help_rating', 'send_deleted')).toBe('sendDeleted');
    expect(historyReasonFor('help_rating_scarce', 'send_private')).toBe('sendPrivate');
    expect(historyReasonFor('help_first_beta', 'video_removed')).toBe('videoRemoved');
  });

  it('the climb itself is named; invites always read "Invite no longer counts"', () => {
    expect(historyReasonFor('setting_send', 'climb_hidden')).toBe('climbHidden');
    expect(historyReasonFor('help_rating', 'climb_draft')).toBe('climbDraft');
    expect(historyReasonFor('community_referral', 'send_removed')).toBe('inviteRemoved');
    expect(historyReasonFor('setting_send', null)).toBe('corrected');
  });
});

describe('referral rows', () => {
  const referralRow = (referredUserId: string, earnedAt: Date): HistoryLedgerRow =>
    ledgerRow({
      kind: 'community_referral',
      sourceId: referredUserId,
      points: 10,
      earnedAt,
      boardType: null,
      climbUuid: null,
      angle: null,
    });

  it('group by month only and sit at the end of the month', () => {
    const groups = buildHistoryGroups(
      [referralRow('a', DEC_3), referralRow('b', DEC_9), ledgerRow({ earnedAt: DEC_3 })],
      showAll,
    );
    expect(groups.map((group) => [group.period, group.kindGroup])).toEqual([
      ['2026-12-03', 'sends'],
      ['2026-12', 'referral'],
    ]);
    expect(groups[1]).toMatchObject({ periodKind: 'month', count: 2, points: 20, copyKey: 'row.referral' });
  });

  it('stay out entirely below the 5-signup floor', () => {
    expect(buildHistoryGroups([referralRow('a', DEC_3)], { showReferrals: false })).toEqual([]);
  });
});

describe('month sections', () => {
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
