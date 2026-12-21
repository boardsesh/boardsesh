import { describe, expect, it } from 'vitest';
import { diffRows } from '../diff';
import { setterClimbExpansion } from '../group-expansions';
import { bucketGroupScope, parseGroupKey } from '../groups';
import { earnerBucketKey } from '../planners/facts';
import { planSettingRows, rankedSenders } from '../planners/setting';
import type { TickFact } from '../types';
import { SCIENCE_REWARD_CONFIG } from '../values';
import { climb, climbs, daysAfter, minutesAfter, NOON, NOON_WEEK, pointsOf, rowsOf, tick } from './fixtures';
import { existing } from './ledger';

/** `count` senders' first sends of `climbUuid`, one a minute from `start`. */
function senders(count: number, climbUuid = 'climb-a', start = NOON, prefix = 'sender'): TickFact[] {
  return Array.from({ length: count }, (_, index) =>
    tick({ userId: `${prefix}-${String(index).padStart(3, '0')}`, climbUuid, createdAt: minutesAfter(start, index) }),
  );
}

describe('sender ranks', () => {
  it('senders 1-10 pay 3 (early), 11-50 pay 1 (later), past 50 nothing', () => {
    // A cap high enough to see every rank.
    const uncapped = [{ version: 1, from: new Date(0), config: { ...SCIENCE_REWARD_CONFIG, setterWeeklyCap: 1000 } }];
    const rows = rowsOf(planSettingRows({ climbs: [climb()], ticks: senders(55), priceVersions: uncapped }), 'setter');
    expect(rowsOf(rows, 'setter', 'setting_early')).toHaveLength(10);
    expect(rowsOf(rows, 'setter', 'setting_later')).toHaveLength(40);
    expect(rows[0]).toMatchObject({ sourceId: 'kilter:climb-a:sender-000', actorId: 'sender-000', bucket: NOON_WEEK });
  });

  it('ranks by pick order (climbed_at, ticks.id), not by when the send was logged', () => {
    const loggedFirst = tick({ userId: 'logged-first', createdAt: NOON, climbedAt: minutesAfter(NOON, 10) });
    const climbedFirst = tick({ userId: 'climbed-first', createdAt: minutesAfter(NOON, 30), climbedAt: NOON });
    const ranked = rankedSenders(climb(), [loggedFirst, climbedFirst]);
    expect(ranked.map((sender) => sender.senderId)).toEqual(['climbed-first', 'logged-first']);
  });

  it('a sender whose first send was imported or only_me takes no rank, and repeats change nothing', () => {
    const ranked = rankedSenders(climb(), [
      tick({ userId: 'imported', origin: 'kilter_pull', climbedAt: minutesAfter(NOON, -10) }),
      tick({ userId: 'imported', createdAt: minutesAfter(NOON, 5) }),
      tick({ userId: 'hidden', audience: 'only_me', climbedAt: minutesAfter(NOON, -9) }),
      tick({ userId: 'counted', createdAt: minutesAfter(NOON, 1) }),
      tick({ userId: 'counted', createdAt: minutesAfter(NOON, 2) }),
    ]);
    expect(ranked).toEqual([expect.objectContaining({ senderId: 'counted', senderNumber: 1 })]);
  });

  it('the setter’s own sends and attempts take no rank', () => {
    const ranked = rankedSenders(climb(), [tick({ userId: 'setter' }), tick({ userId: 'trier', status: 'attempt' })]);
    expect(ranked).toEqual([]);
  });

  it('a catalog climb (no Boardsesh author) or a hidden, draft or unlisted climb pays nobody', () => {
    for (const unpaid of [
      climb({ setterId: null }),
      climb({ isHidden: true }),
      climb({ isDraft: true }),
      climb({ isListed: false }),
    ]) {
      expect(planSettingRows({ climbs: [unpaid], ticks: senders(3) })).toEqual([]);
    }
  });

  it('pays brand-new accounts: there is no age gate', () => {
    expect(planSettingRows({ climbs: [climb()], ticks: senders(1) })).toHaveLength(1);
  });

  it('uses the canonical climb across alias members', () => {
    const ticks = [
      tick({ userId: 'a', climbUuid: 'alias', canonicalClimbUuid: 'climb-a' }),
      tick({ userId: 'a', climbUuid: 'climb-a', createdAt: minutesAfter(NOON, 1) }),
    ];
    expect(planSettingRows({ climbs: [climb()], ticks })).toEqual([
      expect.objectContaining({ sourceId: 'kilter:climb-a:a', climbUuid: 'climb-a' }),
    ]);
  });
});

describe('weekly points cap', () => {
  it('caps the setter at 50 points a week across climbs, clipping the row that crosses it', () => {
    const ticks = [
      ...senders(10, 'climb-0'),
      ...senders(10, 'climb-1', minutesAfter(NOON, 20)),
      ...senders(10, 'climb-2', minutesAfter(NOON, 40)),
    ];
    const rows = planSettingRows({ climbs: climbs(3), ticks });
    expect(pointsOf(rows)).toBe(50);
    expect(rows).toHaveLength(17);
    expect(rows.filter((row) => row.points === 2)).toHaveLength(1);
  });

  it('a hundred early senders still pay 50 (test_model.py:130-141)', () => {
    const ticks = climbs(10).flatMap((sentClimb, index) =>
      senders(10, sentClimb.climbUuid, minutesAfter(NOON, index * 10), `s${index}`),
    );
    expect(pointsOf(planSettingRows({ climbs: climbs(10), ticks }))).toBe(50);
  });

  it('buckets each row by the sender’s first-send server time', () => {
    const ticks = [tick({ userId: 'early' }), tick({ userId: 'next-week', createdAt: daysAfter(NOON, 7) })];
    const rows = planSettingRows({ climbs: [climb()], ticks });
    expect(rows.map((row) => row.bucket)).toEqual([NOON_WEEK, '2026-W25']);
  });

  it('a backdated first send shifts ranks across weeks: rank from pick order, bucket from created_at', () => {
    const ticks = [
      ...senders(10, 'climb-a', NOON),
      tick({ userId: 'backdated', createdAt: daysAfter(NOON, 7), climbedAt: daysAfter(NOON, -1) }),
    ];
    const rows = planSettingRows({ climbs: [climb()], ticks });
    expect(rows.find((row) => row.actorId === 'backdated')).toMatchObject({
      kind: 'setting_early',
      bucket: '2026-W25',
    });
    expect(rows.find((row) => row.actorId === 'sender-009')).toMatchObject({ kind: 'setting_later', points: 1 });
  });

  it('a veto frees points in the cap but every sender keeps their rank', () => {
    const ticks = [...senders(10, 'climb-0'), ...senders(10, 'climb-1', minutesAfter(NOON, 20))];
    ticks.push(...senders(3, 'climb-2', minutesAfter(NOON, 40)));
    const vetoed = planSettingRows({
      climbs: climbs(3),
      ticks,
      overrides: [{ userId: 'setter', kind: 'setting_early', sourceId: 'kilter:climb-0:sender-000' }],
    });
    expect(pointsOf(vetoed)).toBe(50);
    expect(vetoed.find((row) => row.sourceId === 'kilter:climb-0:sender-001')).toMatchObject({ kind: 'setting_early' });
    expect(vetoed.map((row) => row.sourceId)).not.toContain('kilter:climb-0:sender-000');
  });

  it('a veto on setting_early still holds when a backdated send moves the row to setting_later', () => {
    const veto = { userId: 'setter', kind: 'setting_early' as const, sourceId: 'kilter:climb-a:sender-009' };
    const before = planSettingRows({ climbs: [climb()], ticks: senders(10), overrides: [veto] });
    expect(before.map((row) => row.actorId)).not.toContain('sender-009');
    const backdated = tick({ userId: 'backdated', createdAt: daysAfter(NOON, 1), climbedAt: daysAfter(NOON, -1) });
    const after = planSettingRows({ climbs: [climb()], ticks: [...senders(10), backdated], overrides: [veto] });
    expect(after.map((row) => row.actorId)).not.toContain('sender-009');
    expect(after.find((row) => row.actorId === 'sender-008')).toMatchObject({ kind: 'setting_early' });
  });
});

describe('hiding a climb', () => {
  it('revokes its setting rows: setter_climb reaches the weeks they sit in', () => {
    const ticks = senders(3);
    const before = planSettingRows({ climbs: [climb()], ticks });
    expect(before).toHaveLength(3);
    const hidden = climb({ isHidden: true });
    const earnerBuckets = new Set(
      setterClimbExpansion(hidden, ticks).flatMap((key) => {
        const parsed = parseGroupKey(key);
        const scope = parsed ? bucketGroupScope(parsed) : null;
        return scope ? [earnerBucketKey(scope.userId, scope.bucket)] : [];
      }),
    );
    const after = planSettingRows({ climbs: [hidden], ticks }, { earnerBuckets });
    const ledger = before.map((row, index) => existing(index + 1, row));
    const plan = diffRows(after, ledger, [], () => 'climb_hidden');
    expect(plan.revoke).toEqual([1, 2, 3].map((id) => ({ id, reason: 'climb_hidden' })));
  });
});
