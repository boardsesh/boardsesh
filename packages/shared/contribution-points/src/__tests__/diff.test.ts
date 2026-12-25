import { describe, expect, it } from 'vitest';
import { diffRows, isEmptyDiff } from '../diff';
import { applyPlan, existing, live, revoked } from './ledger';
import { planRatingRows } from '../planners/rating';
import type { DesiredRow } from '../types';
import { daysAfter, NOON, NOON_WEEK, tick, climb } from './fixtures';

function desiredRow(overrides: Partial<DesiredRow> = {}): DesiredRow {
  return {
    userId: 'setter',
    actorId: 'sender',
    kind: 'setting_early',
    category: 'setting',
    sourceType: 'climb_sender',
    sourceId: 'kilter:climb-a:sender',
    points: 3,
    earnedAt: NOON,
    bucket: NOON_WEEK,
    configVersion: 1,
    boardType: 'kilter',
    layoutId: 1,
    boardId: 10,
    gymId: 20,
    climbUuid: 'climb-a',
    tickUuid: 'tick-1',
    ...overrides,
  };
}

describe('diffRows', () => {
  it('a rerun plans nothing', () => {
    const row = desiredRow();
    expect(isEmptyDiff(diffRows([row], [existing(1, row)], []))).toBe(true);
  });

  it('inserts a new row and revokes a row no longer wanted, with its reason', () => {
    const kept = desiredRow();
    const gone = existing(2, desiredRow({ sourceId: 'kilter:climb-b:sender', climbUuid: 'climb-b' }));
    const added = desiredRow({ kind: 'setting_later', points: 1 });
    const plan = diffRows([kept, added], [existing(1, kept), gone], [], () => 'climb_hidden');
    expect(plan).toEqual({ insert: [added], revoke: [{ id: 2, reason: 'climb_hidden' }], supersede: [], restore: [] });
  });

  it('supersedes a live row whose value or date changed, never editing it in place', () => {
    const before = existing(1, desiredRow());
    const moved = desiredRow({ earnedAt: daysAfter(NOON, 31), tickUuid: 'tick-2' });
    expect(diffRows([moved], [before], [])).toEqual({ insert: [moved], revoke: [], supersede: [1], restore: [] });
  });

  it('a bucket change supersedes, like an earned_at change', () => {
    const before = existing(1, desiredRow());
    const rebucketed = desiredRow({ bucket: '2026-W25' });
    expect(diffRows([rebucketed], [before], [])).toEqual({
      insert: [rebucketed],
      revoke: [],
      supersede: [1],
      restore: [],
    });
  });

  it('restores an exact revoked match instead of inserting a copy', () => {
    const row = desiredRow();
    const plan = diffRows([row], [], [existing(1, row, NOON, 'send_removed')]);
    expect(plan).toEqual({ insert: [], revoke: [], supersede: [], restore: [1] });
  });

  it('supersedes the live row and restores the older exact match', () => {
    const original = desiredRow();
    const ledger = [
      existing(1, original, NOON, 'superseded'),
      existing(2, desiredRow({ points: 2, configVersion: 2 })),
    ];
    expect(diffRows([original], live(ledger), revoked(ledger))).toEqual({
      insert: [],
      revoke: [],
      supersede: [2],
      restore: [1],
    });
  });

  it('two desired rows with one identity are a planner bug', () => {
    expect(() => diffRows([desiredRow(), desiredRow({ points: 5 })], [], [])).toThrow(/two desired rows/);
  });
});

describe('planner output through diffRows', () => {
  it('a delete then re-log of the same send restores the same rows', () => {
    const ratedSend = tick({ userId: 'rater', quality: 4 });
    const withSend = { climbs: [climb()], ticks: [ratedSend] };
    const withoutSend = { ...withSend, ticks: [] };
    let ledger = applyPlan([], diffRows(planRatingRows(withSend), [], []));
    ledger = applyPlan(
      ledger,
      diffRows(planRatingRows(withoutSend), live(ledger), revoked(ledger), () => 'send_deleted'),
    );
    expect(live(ledger)).toEqual([]);
    const restorePlan = diffRows(planRatingRows(withSend), live(ledger), revoked(ledger));
    expect(restorePlan.insert).toEqual([]);
    expect(restorePlan.restore).toHaveLength(2);
  });
});
