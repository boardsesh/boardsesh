// @vitest-environment jsdom
// The sheet's list, where a tap goes, the completion tap and clearing on close.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
vi.mock('expo-router', () => ({ router: { push } }));
vi.mock('../../haptics', () => ({ hapticSuccess: vi.fn() }));
vi.mock('../long-tasks-flag', () => ({ isLongTasksOn: () => true }));

import { longTasks } from '../registry';
import { clearFinishedTasks, taskOpenTarget, useTaskListItems } from '../task-surfaces';
import { watchTaskCompletions } from '../use-task-completion-haptic';
import { failed, NOW, task } from './task-fixture';

const done = (id: string) => task(id, { state: { is: 'done' } });
const at = (id: string, fraction: number) => task(id, { progress: { type: 'fraction', fraction } });
/** The summary tells at most four times a second. */
const tick = (change: () => void) =>
  act(() => {
    change();
    vi.advanceTimersByTime(1000);
  });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  longTasks.setOwner('alex');
});
afterEach(() => {
  act(() => {
    longTasks.forgetAccounts();
    vi.runAllTimers();
  });
  vi.useRealTimers();
});

describe('the sheet list', () => {
  it('moves a task to its new section, and stays the same list on a tick', () => {
    longTasks.upsert(at('one', 0.1));
    const { result } = renderHook(() => useTaskListItems());
    const before = result.current;
    tick(() => longTasks.upsert(at('one', 0.5)));
    expect(result.current).toBe(before);
    tick(() => longTasks.upsert(failed('one')));
    expect(result.current.map(({ key }) => key)).toEqual(['section:needs-look', 'one']);
  });

  it('clears finished tasks, through the engine when it offers to', () => {
    const clear = vi.fn();
    longTasks.upsert(done('kept-by-engine'), { clear });
    longTasks.upsert(done('forgotten'));
    longTasks.upsert(failed('stays'));
    clearFinishedTasks();
    expect(clear).toHaveBeenCalledOnce();
    expect(longTasks.ids()).not.toContain('forgotten');
    expect(longTasks.ids()).toContain('stays');
  });
});

describe('where a tap on a row goes', () => {
  it('runs the offered `open` over `home`', () => {
    const open = vi.fn();
    expect(taskOpenTarget(task('a'), { open })).toBe(open);
  });

  it('opens `home` without one', () => {
    taskOpenTarget(task('a', { home: { path: '/you', params: { tab: 'videos' } } }), {})?.();
    expect(push).toHaveBeenCalledWith({ pathname: '/you', params: { tab: 'videos' } });
  });

  it('goes nowhere with neither', () => {
    expect(taskOpenTarget(task('a', { home: { path: '' } }), {})).toBeNull();
  });
});

describe('the completion tap', () => {
  it('taps for work that finishes and is gone before the summary tells', () => {
    const tap = vi.fn();
    const leave = watchTaskCompletions(longTasks, () => true, tap);
    longTasks.upsert(at('quick', 0.5));
    longTasks.upsert(done('quick'));
    longTasks.remove('quick');
    expect(tap).toHaveBeenCalledOnce();
    leave();
  });

  it('stays quiet for an engine that taps for itself', () => {
    const tap = vi.fn();
    const leave = watchTaskCompletions(longTasks, () => true, tap);
    longTasks.upsert(task('own', { ownsSuccessTap: true }));
    longTasks.upsert(task('own', { ownsSuccessTap: true, state: { is: 'done' } }));
    expect(tap).not.toHaveBeenCalled();
    leave();
  });

  it('taps once for work that finishes in front of the climber', () => {
    const tap = vi.fn();
    longTasks.upsert(at('one', 0.5));
    longTasks.upsert(done('already'));
    longTasks.upsert(task('auto', { origin: 'automatic' }));
    const leave = watchTaskCompletions(longTasks, () => true, tap);
    tick(() => longTasks.upsert(task('auto', { origin: 'automatic', state: { is: 'done' } })));
    expect(tap).not.toHaveBeenCalled();
    tick(() => longTasks.upsert(done('one')));
    tick(() => longTasks.upsert(at('two', 0.5)));
    expect(tap).toHaveBeenCalledOnce();
    leave();
  });
});
