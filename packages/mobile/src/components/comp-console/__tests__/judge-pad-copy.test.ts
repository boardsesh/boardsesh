import { describe, expect, it } from 'vitest';
import type { PadRefusal } from '../../../lib/comps/comp-pad-refusals';
import { controlNotice, reasonText, refusalLine, type CompsT } from '../judge-pad-copy';

// Echo the key and its options so a test can name the exact sentence chosen.
const t = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key}(${Object.values(options).join('|')})` : key) as unknown as CompsT;

function refusal(overrides: Partial<PadRefusal>): PadRefusal {
  return {
    id: 'tap-1',
    kind: 'top',
    entrantUuid: 'sam',
    name: 'Sam',
    runningOrder: 1,
    reason: 'already_topped',
    ...overrides,
  };
}

describe('refusalLine', () => {
  it('names the climber, what was tapped and the reason', () => {
    expect(refusalLine(t, refusal({}))).toBe('pad.refusal.top(Sam|pad.reason.already_topped)');
    expect(refusalLine(t, refusal({ kind: 'fall', reason: 'entrant_out' }))).toBe(
      'pad.refusal.fall(Sam|pad.reason.entrant_out)',
    );
    expect(refusalLine(t, refusal({ kind: 'withdraw', reason: 'category_closed' }))).toBe(
      'pad.refusal.withdraw(Sam|pad.reason.category_closed)',
    );
  });

  it('says Undo for whose go, or an Undo when that go is gone from the phone', () => {
    expect(refusalLine(t, refusal({ kind: 'void', reason: 'unknown_target' }))).toBe(
      'pad.refusal.void(Sam|pad.reason.unknown_target)',
    );
    expect(
      refusalLine(t, refusal({ kind: 'void', entrantUuid: null, name: null, runningOrder: null, reason: null })),
    ).toBe('pad.refusal.voidUnknown(pad.reason.other)');
  });

  it('names a climber with no screen name by running order', () => {
    expect(refusalLine(t, refusal({ name: null, runningOrder: 7 }))).toBe(
      'pad.refusal.top(pad.climber(7)|pad.reason.already_topped)',
    );
  });
});

describe('reasonText', () => {
  it('has a sentence for each server reason and a fallback for one it does not know', () => {
    expect(reasonText(t, 'ladder_moved_on')).toBe('pad.reason.ladder_moved_on');
    expect(reasonText(t, 'a_reason_from_a_newer_server')).toBe('pad.reason.other');
    expect(reasonText(t, 'toString')).toBe('pad.reason.other');
    expect(reasonText(t, null)).toBe('pad.reason.other');
  });
});

describe('controlNotice', () => {
  it('reads the conflict sentence or the failure, keyed by the move that failed', () => {
    expect(controlNotice(t, { id: 3, kind: 'conflict' })).toEqual({ id: 'control-3', line: 'console.conflict' });
    expect(controlNotice(t, { id: 4, kind: 'error', message: 'No signal' })).toEqual({
      id: 'control-4',
      line: 'No signal',
    });
    expect(controlNotice(t, null)).toBeNull();
  });
});
