import { describe, expect, it } from 'vitest';
import { taskStatusParts } from '../presentation';
import { taskSection } from '../sections';
import { summarizeTasks } from '../summary';
import { homeTabIndicator, warningCount } from '../surfaces';
import { applyTransition } from '../transitions';
import type { TaskState } from '../types';
import { task } from './task-fixture';

const waits: TaskState = { is: 'waiting', reason: 'app-open' };

/** An import that broke off with the app away: it goes on by itself once they are back. */
describe('a task that waits for the app to be open', () => {
  it('stands under Waiting and says so', () => {
    expect(taskSection(waits)).toBe('waiting');
    expect(taskStatusParts(task('one', { state: waits }))).toEqual([{ kind: 'copy', copy: 'app-open' }]);
  });

  it('warns nobody: the tab keeps its ring', () => {
    const summary = summarizeTasks([task('one', { state: waits, progress: { type: 'fraction', fraction: 0.6 } })]);
    expect(summary).toMatchObject({ waitingCount: 1, needsLookCount: 0 });
    expect(warningCount(summary)).toBe(0);
    expect(homeTabIndicator(summary)).toEqual({ kind: 'ring', step: 50 });
  });

  it('comes from running and goes back to it with its first start', () => {
    const left = applyTransition(task('one', { startedAt: 2_000 }), waits, 3_000);
    expect(left.isApplied).toBe(true);
    const back = applyTransition(left.record, { is: 'running' }, 4_000);
    expect(back).toMatchObject({ isApplied: true, record: { startedAt: 2_000, state: { is: 'running' } } });
    expect(applyTransition(left.record, { ...waits }, 4_000)).toMatchObject({ isApplied: false, reason: 'same-state' });
  });
});
