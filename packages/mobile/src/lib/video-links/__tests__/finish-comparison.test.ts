import { expect, it } from 'vitest';
import type { ReadDevice } from '../../attempts/read-ending';
import { reconcileEndings, reviewEnding } from '../../attempts/review-groups';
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
  expect(report).not.toMatch(/Tester labels|false alarms|If logged/);
  expect(report).not.toMatch(/19765|0\.799|25000/);
  expect(summarizeFinishes(before)).not.toMatch(/0\.799|19765|automatic|policy|band/i);
});

it('distinguishes changing a posting reminder from changing top priority', () => {
  const first = run('automatic', 0.89, 0.64);
  const other = run('cpu', 0.64, 0.89);
  const framed = { rank: 0.64, anchorMs: 19765, framedSupport: 1 } as const;
  Object.assign(first.samples[1], finishDecision(framed, 25000, 25000, 'automatic'));
  Object.assign(other.samples[0], finishDecision(framed, 25000, 25000, 'cpu'));
  const report = compareBackground(first, other, [true, false]);
  expect(report).toContain('0 priorities · 0 top decisions · 0 logged attempt prompts');
  expect(report).toContain('Finish reminders on logged sends · 1 added · 1 removed');
  expect(report).toContain('Attempts without a finish reminder · 0 → 1');
});

it('counts lost and recovered sends even when the number of hits stays the same', () => {
  const first = run('automatic', 0.81, 0.2, 0.86, 0.22, 0.34);
  const other = run('cpu', 0.15, 0.95, 0.21, 0.92, 0.28);
  const report = compareBackground(first, other, [true, true, false, false, true]);
  expect(report).toContain('Tester labels · Sends 3 · Attempts 2');
  expect(report).toContain('Top picks · Sends lost 1 · Recovered 1');
  expect(report).toContain('False alarms · Added 1 · Cleared 1');
  expect(report).toContain('Sends left as attempts · 1 → 2');
  expect(report).toContain('Attempts without a finish reminder · 1 → 1');
  expect(report).not.toMatch(/true|false,|0\.81|19765|25000/);
});

it('uses all-send and all-attempt labels and rejects misaligned mixed answers', () => {
  const first = run('automatic', 0.4, 0.8);
  const other = run('cpu', 0.29, 0.81);
  for (const group of ['sends', 'attempts'] as const) {
    const report = compareBackground({ ...first, group }, { ...other, group });
    expect(report).toContain(
      group === 'sends' ? 'Sends left as attempts · 0 → 1' : 'Attempts without a finish reminder · 1 → 1',
    );
    expect(report).not.toContain(group === 'sends' ? 'If logged as sends' : 'If logged as attempts');
    expect(compareBackground({ ...first, group }, { ...other, group }, [true, false])).toBeUndefined();
  }
  for (const marks of [[], [true], [true, true], [false, false], [true, true, false]]) {
    expect(compareBackground(first, other, marks)).toBeUndefined();
  }
});

it('reports the same protections as importing one video against each possible log result', () => {
  const id = 'selected';
  const candidate = { anchorMs: 8000, rank: 0.68 };
  for (const raw of [
    {},
    candidate,
    { ...candidate, framedSupport: 1 as const },
    { ...candidate, mirrorSupport: 1 as const },
    { ...candidate, rank: 0.1, matchReview: 1 as const },
    { reviewOnlyCrowded: 1 as const },
    ...[0.1, 0.3, 0.49, 0.5, 0.8].map((rank) => ({ ...candidate, rank })),
  ]) {
    const policy = finishDecision(raw, 25000, 25000, 'cpu').policy!;
    const hint = reviewEnding(raw, 25000);
    const checked = { visited: new Set([id]), hints: new Map(hint ? [[id, hint]] : []) };
    const apply = (outcome: 'try' | 'send') =>
      reconcileEndings([{ id }], new Map([[id, { source: 'log', outcome }]]), checked);
    expect(policy.askOnAttempt).toBe(!apply('try').defaults.has(id));
    expect(policy.remindOnSend).toBe(apply('send').hints.get(id)?.priority === 'check');
  }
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

it('compares Android CPU checks only with the same model in the background', () => {
  const android = run('androidCpu', 0.9, 0.3);
  expect(foregroundBaseline(android)).toBe(true);
  expect(compareBackground(android, android)).toContain('MoveNet CPU');
  expect(compareBackground(android, run('cpu', 0.9, 0.3))).toBeUndefined();
  expect(compareBackground(run('automatic', 0.9, 0.3), android)).toBeUndefined();
});
