import { describe, expect, it } from 'vitest';
import { EMPTY_SUMMARY, type TaskSummary } from '../summary';
import { homeRow, homeTabIndicator, ringStep, taskListItems } from '../surfaces';
import type { TaskSection } from '../sections';

const summary = (changes: Partial<TaskSummary>): TaskSummary => ({ ...EMPTY_SUMMARY, ...changes });

describe('the Home tab', () => {
  it.each([
    [0, 0],
    [24, 0],
    [25, 25],
    [74, 50],
    [99, 75],
    [100, 100],
  ])('%i percent draws the %i step', (percent, step) => {
    expect(ringStep(percent)).toBe(step);
  });

  it('draws nothing with no work, or only finished work', () => {
    expect(homeTabIndicator(EMPTY_SUMMARY)).toEqual({ kind: 'none' });
    expect(homeTabIndicator(summary({ worst: 'done' }))).toEqual({ kind: 'none' });
  });

  it('draws a ring, with no step while nothing knows how far it is', () => {
    expect(homeTabIndicator(summary({ runningCount: 1, percent: 60 }))).toEqual({ kind: 'ring', step: 50 });
    expect(homeTabIndicator(summary({ waitingCount: 1 }))).toEqual({ kind: 'ring', step: null });
  });

  it('puts what needs a look first', () => {
    expect(homeTabIndicator(summary({ runningCount: 2, needsLookCount: 1 }))).toEqual({ kind: 'attention' });
  });
});

describe('the Running now row', () => {
  it('counts the others beside the lead', () => {
    expect(homeRow(summary({ runningCount: 2, waitingCount: 1, worst: 'waiting' }))).toEqual({
      kind: 'active',
      others: 2,
      needsLook: 0,
      isRunning: true,
    });
  });

  it('turns to what needs a look once nothing is at work', () => {
    expect(homeRow(summary({ needsLookCount: 2, worst: 'failed' }))).toEqual({ kind: 'needs-look', count: 2 });
  });

  it('stays for finished tasks and hides with none', () => {
    expect(homeRow(summary({ worst: 'done' }))).toEqual({ kind: 'finished' });
    expect(homeRow(EMPTY_SUMMARY)).toEqual({ kind: 'hidden' });
  });
});

describe('the activity list', () => {
  const sections: Record<string, TaskSection> = { a: 'finished', b: 'running', c: 'running', d: 'needs-look' };

  it('groups by section in a fixed order and marks each card end', () => {
    const items = taskListItems(['b', 'c', 'd', 'a', 'gone'], (id) => sections[id]);
    expect(items.map((item) => item.key)).toEqual([
      'section:running',
      'b',
      'c',
      'section:needs-look',
      'd',
      'section:finished',
      'a',
    ]);
    expect(items[1]).toMatchObject({ isFirst: true, isLast: false });
    expect(items[2]).toMatchObject({ isFirst: false, isLast: true });
  });

  it('is empty with no tasks', () => {
    expect(taskListItems([], () => undefined)).toEqual([]);
  });
});
