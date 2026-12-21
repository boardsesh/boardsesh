/**
 * The pure parts of the rebuild: its stored cursor, the dry-run report and the
 * adversarial profile. No database.
 */
import { describe, expect, it } from 'vite-plus/test';
import {
  buildRow,
  SETTER_PAIR_MONTH_CAP,
  type DesiredRow,
  type LiveContributionKind,
} from '@boardsesh/contribution-points';
import { ADVERSARIAL_TARGET_RUNG_BELOW, simulateAdversarialProfile } from '../adversarial-profile';
import { createDryRunAccumulator, summarise } from '../dry-run-report';
import { formatRebuildCursor, holdsLedgerWrites, parseRebuildCursor } from '../rebuild-cursor';

const EMPTY_DIFF = { insert: [], revoke: [], supersede: [], restore: [] };

function row(kind: LiveContributionKind, userId: string, actorId: string, gymId: number | null = null): DesiredRow {
  return buildRow(kind, {
    userId,
    actorId,
    sourceId: `kilter:climb:${actorId}:${kind}`,
    earnedAt: new Date('2026-03-01T10:00:00Z'),
    boardType: 'kilter',
    layoutId: 1,
    boardId: gymId === null ? null : 9,
    gymId,
    climbUuid: 'climb',
    tickUuid: `${actorId}-tick`,
  });
}

describe('rebuild cursor', () => {
  it('reads every stored state and holds ledger writes only while waiting or backfilling facts', () => {
    expect(parseRebuildCursor(null)).toEqual({ state: 'idle' });
    expect(parseRebuildCursor('requested')).toEqual({ state: 'requested' });
    expect(parseRebuildCursor(formatRebuildCursor('facts'))).toEqual({ state: 'running', phase: 'facts', after: '' });
    expect(parseRebuildCursor('plan:user:with:colons')).toEqual({
      state: 'running',
      phase: 'plan',
      after: 'user:with:colons',
    });
    // An older version's position never runs unattended.
    expect(parseRebuildCursor('climb:kilter:abc')).toEqual({ state: 'requested' });
    expect([null, 'requested', 'facts:', 'facts:t1', 'plan:u1', 'totals:'].map(holdsLedgerWrites)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('dry-run report', () => {
  it('sums rungs, setter concentration, places and the diff without keeping a row', () => {
    const report = createDryRunAccumulator();
    // Setter A: five senders, one of them dominant. Setter B: two senders only.
    const senders = ['s1', 's2', 's3', 's4', 's5'];
    const setterRows = senders.flatMap((senderId) =>
      senderId === 's1'
        ? [row('setting_send', 'setter-a', senderId, 77), row('setting_early', 'setter-a', senderId, 77)]
        : [row('setting_send', 'setter-a', senderId)],
    );
    report.addPage(5, setterRows, { ...EMPTY_DIFF, insert: setterRows });
    const otherRows = [row('setting_send', 'setter-b', 's1'), row('setting_send', 'setter-b', 's2')];
    report.addPage(2, otherRows, { ...EMPTY_DIFF, supersede: [1], restore: [2] });
    for (let index = 0; index < 5; index++) {
      report.addPage(1, [row('help_first_beta', 'poster', `climb-${index}`)], EMPTY_DIFF);
    }

    const result = report.finish();
    expect([result.pages, result.climbers, result.earners]).toEqual([7, 12, 3]);
    // setter-a 13, setter-b 4, poster 50.
    expect(result.rungDistribution).toEqual({ '1': 1, none: 1, '2': 1 });
    expect(result.settersWithOutsideSends).toEqual({ count: 2, medianRung: 1, topPercentRung: 1 });
    // setter-a's top three senders hold 5 + 2 + 2 of 13 points.
    expect(result.topSenderShare).toMatchObject({ count: 1, p50: 9 / 13, settersWithFewSenders: 1 });
    expect(result.topSenderShare.concentratedSetters).toBe(0);
    expect(result.place).toEqual({ rowsWithPlace: 13, gymShare: 2 / 13, boardShare: 2 / 13 });
    expect(result.diff).toEqual({ insert: 6, revoke: 0, supersede: 1, restore: 1, supersededRate: 1 / 7 });
    expect(result.rowsByKind.setting_send).toEqual({ rows: 7, points: 14 });
  });

  it('summarises an empty distribution as nulls', () => {
    expect(summarise([])).toEqual({ count: 0, p50: null, p90: null, max: null });
    expect(summarise([3, 1, 2])).toEqual({ count: 3, p50: 2, p90: 3, max: 3 });
  });
});

describe('adversarial profile', () => {
  it('plays the farming budget through the planners and reports the rung it reaches', () => {
    const report = simulateAdversarialProfile();
    expect([report.days, report.socks]).toEqual([90, 3]);
    // 10 rated sends a day at fresh climb-angles: a rating and a scarcity bonus each.
    expect(report.pointsByKind.help_rating).toBe(900);
    expect(report.pointsByKind.help_rating_scarce).toBe(900);
    // 2 first betas a day.
    expect(report.pointsByKind.help_first_beta).toBe(2 * 90 * 10);
    // Each sock counts 5 of the account's climbs a month for 3 months: send, early and star rows.
    const countedClimbs = 3 * SETTER_PAIR_MONTH_CAP * 3;
    expect(report.pointsByKind.setting_send).toBe(countedClimbs * 2);
    expect(report.pointsByKind.setting_early).toBe(countedClimbs * 3);
    expect(report.pointsByKind.setting_star).toBe(countedClimbs * 2);
    expect(report.lifetime).toBe(Object.values(report.pointsByKind).reduce((sum, points) => sum + points, 0));
    // Pinned at today's prices: the profile clears decision 2's target (below Rung 4).
    // The retune is an open owner decision; this flips when prices or guards change.
    expect([report.lifetime, report.rung, ADVERSARIAL_TARGET_RUNG_BELOW]).toEqual([3915, 7, 4]);
    expect(report.meetsTarget).toBe(false);
  });

  it('gains nothing from socks that never reach three setters or from a single day', () => {
    const oneDay = simulateAdversarialProfile({ days: 1, socks: 0 });
    expect(oneDay.lifetime).toBe(10 * 2 + 2 * 10);
    expect(simulateAdversarialProfile({ days: 30, socks: 2 }).pointsByKind.setting_send).toBe(2 * 5 * 2);
  });
});
