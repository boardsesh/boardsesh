import { describe, expect, it } from 'vitest';
import { progressFraction, progressNumber } from '../progress';
import type { Progress } from '../types';
import { fraction, words } from './task-fixture';

const phases = (current: number, phaseFraction: number | null, weights = [1, 3, 1]): Progress => ({
  type: 'phases',
  phases: weights.map((weight, index) => ({ id: `phase-${index}`, weight, words: words(`phase${index}`) })),
  current,
  phaseFraction,
});
const units = (done: number, total: number, unit: 'videos' | 'bytes' = 'videos'): Progress => ({
  type: 'units',
  done,
  total,
  unit,
});

describe('how far a task is', () => {
  it.each<[string, Progress, number | null]>([
    ['unknown', { type: 'unknown' }, null],
    ['a fraction', fraction(0.4), 0.4],
    ['a fraction past the end', fraction(1.2), 1],
    ['a fraction below zero', fraction(-0.2), 0],
    ['a fraction that is no number', fraction(Number.NaN), null],
    ['units', units(3, 12), 0.25],
    ['more units than there are', units(13, 12), 1],
    ['units with no total yet', units(3, 0), null],
    ['the first phase', phases(0, 0.5), 0.1],
    ['a later phase', phases(1, 0.5), 0.5],
    ['a later phase that cannot say', phases(1, null), 0.2],
    ['a first phase that cannot say', phases(0, null), null],
    ['every phase behind it', phases(3, null), 1],
    ['a phase past its end', phases(1, 7), 0.8],
    ['a phase below zero', phases(1, -7), 0.2],
    ['no phases', phases(0, 0.5, []), null],
    ['phases with no weight', phases(0, 0.5, [0, 0]), null],
    ['a negative weight', phases(1, 0.5, [-5, 1, 1]), 0.25],
  ])('%s', (_name, progress, expected) => {
    const reached = progressFraction(progress);
    if (expected === null) {
      expect(reached).toBeNull();
    } else {
      expect(reached).toBeCloseTo(expected, 10);
    }
  });
});

describe('the one number', () => {
  it('counts what a climber can count, and rounds down', () => {
    expect(progressNumber(units(3, 12))).toEqual({ kind: 'count', done: 3, total: 12 });
    expect(progressNumber(units(3.9, 12))).toEqual({ kind: 'count', done: 3, total: 12 });
    expect(progressNumber(units(-1, 12))).toEqual({ kind: 'count', done: 0, total: 12 });
    expect(progressNumber(units(14, 12))).toEqual({ kind: 'count', done: 12, total: 12 });
  });

  it.each([
    [0, 0],
    [0.29, 29],
    [0.4299, 42],
    [0.999, 99],
    [1, 99],
  ])('%s is %s% while the task runs', (value, percent) => {
    expect(progressNumber(fraction(value), { is: 'running' })).toEqual({ kind: 'percent', percent });
  });

  it('shows bytes and phases as a percent', () => {
    expect(progressNumber(units(50, 200, 'bytes'))).toEqual({ kind: 'percent', percent: 25 });
    expect(progressNumber(phases(1, null))).toEqual({ kind: 'percent', percent: 20 });
  });

  it('says 100 only once the task is done', () => {
    expect(progressNumber(fraction(1))).toEqual({ kind: 'percent', percent: 99 });
    expect(progressNumber(fraction(0.97), { is: 'done' })).toEqual({ kind: 'percent', percent: 100 });
  });

  it('has none when the task cannot say', () => {
    expect(progressNumber({ type: 'unknown' })).toEqual({ kind: 'none' });
    expect(progressNumber(phases(0, null))).toEqual({ kind: 'none' });
    expect(progressNumber(units(3, 0))).toEqual({ kind: 'none' });
  });
});
