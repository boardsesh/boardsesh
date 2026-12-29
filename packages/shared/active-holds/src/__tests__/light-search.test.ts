import { expect, it } from 'vitest';
import { lightRanking, lightSearch } from '../light-search';

const signals = (...scores: number[]) => scores.map((score, holdId) => ({ holdId, score }));

it('retains strong picks and scores weaker signals without marking them', () => {
  const cells = signals(0.82, 0.19, 0.75, 0.4, 0.93, 0.13, 0.01);
  const { selected, evidence } = lightSearch(cells, false);
  expect(selected).toEqual(new Set([0, 2, 4]));
  expect(lightRanking(evidence).anchors).toEqual([4, 0, 2, 3, 1]);
  expect(lightSearch(cells, true).selected).toEqual(new Set([0, 2, 3, 4]));
  expect(cells[0].holdId).toBe(0);
});

it('uses the strongest three for a dim scan with a clear peak', () => {
  const dim = signals(0.13, 0.49, 0.52, 0.35);
  expect(lightSearch(dim, false).selected).toEqual(new Set([1, 2, 3]));
  expect(lightSearch(signals(0.49, 0.49, 0.49), false).selected.size).toBe(0);
  expect(lightSearch(signals(0.99, 0.98, 0.04), false).selected.size).toBe(0);
  expect(lightSearch(signals(0.7, 0.2, 0.2), false).selected.size).toBe(0);
  expect(lightSearch(signals(0.99, 0.95), false).selected.size).toBe(0);
});

it('only accepts an isolated pair with history and two strong lights, even in dim mode', () => {
  expect(lightSearch(signals(0.99, 0.7, 0.04), false, true).selected).toEqual(new Set([0, 1]));
  expect(lightSearch(signals(0.99, 0.69), true, true).selected.size).toBe(0);
  expect(lightSearch(signals(0.99, 0.7, 0.1), false, true).selected.size).toBe(3);
});

it('bounds the contribution from highlights and drops invalid scores', () => {
  const cells = signals(NaN, Infinity, 1, 0.9, 0.84, ...Array<number>(50).fill(0.01));
  const { evidence } = lightSearch(cells, false);
  expect(evidence).toHaveLength(24);
  const { weights, anchors } = lightRanking(evidence);
  expect(anchors).toEqual([2, 3, 4]);
  expect(weights[2]).toBe(10);
  expect(weights[3]).toBeGreaterThan(weights[4]);
  expect(weights[4]).toBeGreaterThan(weights[5]);
});
