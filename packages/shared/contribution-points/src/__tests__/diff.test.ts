import { describe, expect, it } from 'vitest';
import { diffRows, isEmptyDiff, type RowDiffPlan } from '../diff';
import { planRatingRows } from '../planners/rating';
import { planSettingRows } from '../planners/setting';
import type { DesiredRow, ExistingRow } from '../types';
import { accounts, climb, daysAfter, NOON, settingFacts, tick } from './fixtures';

function desiredRow(overrides: Partial<DesiredRow> = {}): DesiredRow {
  return {
    userId: 'setter',
    actorId: 'sender',
    kind: 'setting_send',
    category: 'setting',
    sourceType: 'climb_sender',
    sourceId: 'kilter:climb-a:sender',
    points: 2,
    earnedAt: NOON,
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

const existing = (
  id: number,
  row: DesiredRow,
  revokedAt: Date | null = null,
  revokeReason: ExistingRow['revokeReason'] = null,
): ExistingRow => ({
  ...row,
  // A fresh Date proves equality is by instant, not by reference.
  earnedAt: new Date(row.earnedAt.getTime()),
  id,
  revokedAt,
  revokeReason,
});

/** Apply a plan to an in-memory ledger, in the worker's order. */
function applyPlan(ledger: ExistingRow[], plan: RowDiffPlan): ExistingRow[] {
  const revokedIds = new Map<number, ExistingRow['revokeReason']>([
    ...plan.supersede.map((id): [number, ExistingRow['revokeReason']] => [id, 'superseded']),
    ...plan.revoke.map(({ id, reason }): [number, ExistingRow['revokeReason']] => [id, reason]),
  ]);
  const updated = ledger.map((row) => {
    if (revokedIds.has(row.id)) {
      return { ...row, revokedAt: NOON, revokeReason: revokedIds.get(row.id) ?? null };
    }
    return plan.restore.includes(row.id) ? { ...row, revokedAt: null, revokeReason: null } : row;
  });
  const nextId = Math.max(0, ...ledger.map((row) => row.id)) + 1;
  return [...updated, ...plan.insert.map((row, index) => existing(nextId + index, row))];
}

const live = (ledger: ExistingRow[]) => ledger.filter((row) => row.revokedAt === null);
const revoked = (ledger: ExistingRow[]) => ledger.filter((row) => row.revokedAt !== null);

describe('diffRows', () => {
  it('a rerun plans nothing', () => {
    const row = desiredRow();
    expect(isEmptyDiff(diffRows([row], [existing(1, row)], []))).toBe(true);
  });

  it('inserts a new row and revokes a row no longer wanted, with its reason', () => {
    const kept = desiredRow();
    const gone = existing(2, desiredRow({ sourceId: 'kilter:climb-b:sender', climbUuid: 'climb-b' }));
    const added = desiredRow({ kind: 'setting_star' });
    const plan = diffRows([kept, added], [existing(1, kept), gone], [], () => 'climb_hidden');
    expect(plan).toEqual({ insert: [added], revoke: [{ id: 2, reason: 'climb_hidden' }], supersede: [], restore: [] });
  });

  it('supersedes a live row whose value or date changed, never editing it in place', () => {
    const before = existing(1, desiredRow());
    const moved = desiredRow({ earnedAt: daysAfter(NOON, 31), tickUuid: 'tick-2' });
    expect(diffRows([moved], [before], [])).toEqual({ insert: [moved], revoke: [], supersede: [1], restore: [] });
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
      existing(2, desiredRow({ points: 3, configVersion: 2 })),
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
  it('rerunning a planner after applying its plan plans nothing', () => {
    const facts = settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks: [tick({ quality: 5 })] });
    const firstPlan = diffRows(planSettingRows(facts), [], []);
    const ledger = applyPlan([], firstPlan);
    expect(isEmptyDiff(diffRows(planSettingRows(facts), live(ledger), revoked(ledger)))).toBe(true);
  });

  it('a delete then re-log of the same send restores the same row', () => {
    const ratedSend = tick({ userId: 'rater', quality: 4 });
    const withSend = { climbs: [climb()], ticks: [ratedSend], accounts: accounts('rater') };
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
