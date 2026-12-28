import { expect, it } from 'vitest';
import type { ReadDevice } from '../../attempts/read-ending';
import { finishDecision } from '../finish-accuracy';
import { compareBackground, foregroundBaseline } from '../finish-comparison';
import { type FinishMeasurement, summarizeFinishes } from '../finish-summary';

function run(device: ReadDevice, ...scores: (number | undefined)[]): FinishMeasurement {
  return {
    group: 'mixed',
    requested: scores.length,
    status: 'complete',
    skipped: 0,
    elapsedMs: 7_500,
    samples: scores.map((rank) => ({
      durationMs: 25000,
      scanMs: 500,
      openMs: 12,
      ...finishDecision({ anchorMs: 19765, rank }, 25000, 25000, device),
    })),
  };
}

it('compares every threshold in both directions even when the number of top picks stays the same', () => {
  const before = run('automatic', 0.29, 0.8, 0.5, 0.499, 0.799, 0.3);
  const repeat = run('neuralEngine', 0.8, 0.299, 0.499, 0.5, 0.3, 0.799);
  expect(foregroundBaseline(before)).toBe(true);
  const report = compareBackground(before, repeat);
  expect(report).toContain('6 videos · Prefer Neural Engine');
  expect(report).toContain('0.3 × 2 · 0.5 × 6 · 0.8 × 2');
  expect(report).toContain('6 priorities · 2 top decisions · 2 logged attempt prompts');
  expect(report).toContain('6 paired · 0 lost · 0 gained · 0 absent on both');
  expect(report).not.toMatch(/19765|0\.799|25000/);
  expect(summarizeFinishes(before)).not.toMatch(/0\.799|19765|automatic|policy|band/i);
});

it('counts missing ranks and protected prompts separately, including matches below the score cutoffs', () => {
  const first = run('automatic', undefined, 0.8, undefined, 0.1);
  const other = run('cpu', undefined, undefined, 0.99, 0.1);
  Object.assign(other.samples[3], finishDecision({ anchorMs: 12345, rank: 0.1, matchReview: 1 }, 25000, 25000, 'cpu'));
  const report = compareBackground(first, other);
  expect(report).toContain('4 videos · CPU');
  expect(report).toContain('1 paired · 1 lost · 1 gained · 1 absent on both');
  expect(report).toContain('0.3 × 0 · 0.5 × 0 · 0.8 × 0');
  expect(report).toContain('3 priorities · 3 top decisions · 3 logged attempt prompts');
  expect(report).toContain('Replays · 4 on both runs · 1 moved over 250 ms');
});

it('rejects partial, mixed, misaligned or missing processor evidence', () => {
  const first = run('automatic', 0.8, 0.2);
  const other = run('cpu', 0.8, 0.2);
  for (const invalid of [
    first,
    run('cpu', 0.8),
    run('cpu', NaN, 0.2),
    { ...other, skipped: 1 },
    { ...other, status: 'interrupted' as const },
    { ...other, group: 'attempts' as const },
    { ...other, samples: [other.samples[0], run('neuralEngine', 0.2).samples[0]] },
    { ...other, samples: [other.samples[0], { ...other.samples[1], policy: undefined }] },
    { ...other, samples: [other.samples[0], { ...other.samples[1], durationMs: 25001 }] },
  ]) {
    expect(compareBackground(first, invalid)).toBeUndefined();
  }
  expect(compareBackground(other, other)).toBeUndefined();
  expect(compareBackground({ ...first, status: 'stopped' }, other)).toBeUndefined();
  const policy = other.samples[0].policy!;
  policy.openedMs++;
  expect(compareBackground(first, other)).toBeUndefined();
});
