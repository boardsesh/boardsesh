// @vitest-environment jsdom
// The sheet's list, the Home tab's status, the completion tap and clearing on close.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
vi.mock('react-i18next', () => {
  const t = (key: string, params?: { count?: number }) => `${key}:${params?.count ?? ''}`;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../haptics', () => ({ hapticSuccess: vi.fn() }));
vi.mock('../long-tasks-flag', () => ({ isLongTasksOn: () => true }));

import { longTasks } from '../registry';
import { clearFinishedTasks, useTaskListItems } from '../task-surfaces';
import { useHomeTabStatus } from '../use-home-tab-status';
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

describe('the Home tab status', () => {
  it('draws again on another quarter only, and speaks the count', () => {
    let draws = 0;
    const { result } = renderHook(() => {
      draws += 1;
      return useHomeTabStatus('Home');
    });
    tick(() => longTasks.upsert(at('one', 0.3)));
    expect(result.current).toEqual({
      indicator: { kind: 'ring', step: 25 },
      spoken: 'mobile.longTasks.tab.running:1',
    });
    const after = draws;
    tick(() => longTasks.upsert(at('one', 0.4)));
    expect(draws).toBe(after);
  });

  it('shows the full ring briefly when the work finishes', () => {
    const { result } = renderHook(() => useHomeTabStatus('Home'));
    tick(() => longTasks.upsert(at('one', 0.6)));
    tick(() => longTasks.upsert(done('one')));
    expect(result.current.indicator).toEqual({ kind: 'ring', step: 100 });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.indicator).toEqual({ kind: 'none' });
  });

  it('says nothing for the other tabs of a shared item', () => {
    longTasks.upsert(failed('one'));
    const { result } = renderHook(() => useHomeTabStatus('Climbs', false));
    expect(result.current).toEqual({ indicator: { kind: 'none' } });
  });
});

describe('the completion tap', () => {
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
