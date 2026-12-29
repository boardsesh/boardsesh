// @vitest-environment jsdom
// The Home tab's status: when it draws again, the closing ring, and what a screen reader hears.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));
vi.mock('react-i18next', () => {
  const t = (key: string, params?: { label: string; count: number }) => `${key}|${params?.label}|${params?.count}`;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../long-tasks-flag', () => ({ isLongTasksOn: () => true }));

import { longTasks } from '../registry';
import { useHomeTabStatus } from '../use-home-tab-status';
import { failed, NOW, task } from './task-fixture';

const at = (id: string, fraction: number) => task(id, { progress: { type: 'fraction', fraction } });
const done = (id: string) => task(id, { state: { is: 'done' } });
/** The summary tells at most four times a second. */
const tick = (change: () => void) =>
  act(() => {
    change();
    vi.advanceTimersByTime(300);
  });
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

function renderStatus() {
  const draws = { count: 0 };
  const view = renderHook(() => {
    draws.count += 1;
    return useHomeTabStatus('Home');
  });
  return { ...view, draws };
}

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

describe('what draws again', () => {
  it('is another quarter, another count or another kind, and nothing else', () => {
    const { result, draws } = renderStatus();
    tick(() => longTasks.upsert(at('one', 0.3)));
    const first = result.current;
    const after = draws.count;
    tick(() => longTasks.upsert(at('one', 0.45)));
    expect([draws.count, result.current]).toEqual([after, first]);

    tick(() => longTasks.upsert(at('one', 0.55)));
    expect(result.current.indicator).toEqual({ kind: 'ring', step: 50 });
    tick(() => longTasks.upsert(at('two', 0.55)));
    expect(result.current.spoken).toBe('mobile.longTasks.tab.running|Home|2');
    tick(() => {
      longTasks.remove('two');
      longTasks.upsert(failed('one'));
    });
    expect(result.current).toEqual({
      indicator: { kind: 'attention' },
      spoken: 'mobile.longTasks.tab.needsLook|Home|1',
    });
  });

  it('is plain after their own Stop, with no closing ring', () => {
    const { result } = renderStatus();
    tick(() => longTasks.upsert(at('one', 0.6)));
    tick(() => longTasks.upsert(task('one', { state: { is: 'stopped' } })));
    expect(result.current).toEqual({ indicator: { kind: 'none' } });
  });

  it('ignores a server job, and speaks only what the phone is doing', () => {
    const tier = { is: 'keeps-going', via: 'server' } as const;
    const { result } = renderStatus();
    tick(() => longTasks.upsert(task('server', { tier })));
    expect(result.current).toEqual({ indicator: { kind: 'none' } });
    tick(() => longTasks.upsert(at('phone', 0.3)));
    expect(result.current).toEqual({
      indicator: { kind: 'ring', step: 25 },
      spoken: 'mobile.longTasks.tab.running|Home|1',
    });
    tick(() => longTasks.upsert(task('server', { tier, state: failed('x').state })));
    expect(result.current.indicator).toEqual({ kind: 'attention' });
  });

  it('counts what waits when nothing runs', () => {
    const { result } = renderStatus();
    tick(() => longTasks.upsert(task('one', { state: { is: 'waiting', reason: 'wifi' } })));
    expect(result.current.spoken).toBe('mobile.longTasks.tab.waiting|Home|1');
  });
});

describe('the closing ring', () => {
  it('stays two seconds, then the tab is plain again', () => {
    const { result } = renderStatus();
    tick(() => longTasks.upsert(at('one', 0.6)));
    tick(() => longTasks.upsert(done('one')));
    expect(result.current).toEqual({ indicator: { kind: 'ring', step: 100 } });
    wait(1600);
    expect(result.current.indicator).toEqual({ kind: 'ring', step: 100 });
    wait(400);
    expect(result.current).toEqual({ indicator: { kind: 'none' } });
  });

  it('never shows for work that was stopped or failed', () => {
    const { result } = renderStatus();
    tick(() => longTasks.upsert(at('one', 0.6)));
    tick(() => longTasks.upsert(failed('one')));
    expect(result.current.indicator).toEqual({ kind: 'attention' });
  });
});
