// @vitest-environment jsdom
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));

import { useTask, useTaskActions, useTaskIds, useTaskSummary } from '../hooks';
import { longTasks } from '../registry';
import { failed, NOW, task } from './task-fixture';

const at = (id: string, fraction: number) => task(id, { progress: { type: 'fraction', fraction } });

let draws: string[];
function Row({ id }: { id: string }) {
  draws.push(id);
  useTaskActions(id);
  return <p>{useTask(id)?.state.is}</p>;
}
function List() {
  draws.push('list');
  return useTaskIds().map((id) => <Row key={id} id={id} />);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  draws = [];
  longTasks.setOwner('alex');
});
afterEach(() => {
  act(() => {
    longTasks.forgetAccounts();
    vi.runAllTimers();
  });
  vi.useRealTimers();
});

it('draws only the row of the task that ticked', () => {
  longTasks.upsert(at('one', 0.1), { stop: vi.fn() });
  longTasks.upsert(at('two', 0.1), { stop: vi.fn() });
  render(<List />);
  draws = [];
  act(() => longTasks.upsert(at('one', 0.2), { stop: vi.fn() }));
  expect(draws).toEqual(['one']);
  // Too small a step to see.
  act(() => longTasks.upsert(at('one', 0.2001), { stop: vi.fn() }));
  expect(draws).toEqual(['one']);
});

it('draws only the row whose action came or went', () => {
  longTasks.upsert(failed('one'), {});
  longTasks.upsert(failed('two'), {});
  render(<List />);
  draws = [];
  act(() => {
    longTasks.adopt('one', { retry: vi.fn() });
  });
  expect(draws).toEqual(['one']);
});

it('gives the same list until a task comes or goes', () => {
  longTasks.upsert(at('one', 0.1));
  const { result, rerender } = renderHook(() => useTaskIds());
  const before = result.current;
  act(() => longTasks.upsert(at('one', 0.5)));
  rerender();
  expect(result.current).toBe(before);
  act(() => longTasks.upsert(at('two', 0)));
  expect(result.current).toEqual(['one', 'two']);
});

it('says when a task is gone, and follows another id', () => {
  longTasks.upsert(at('one', 0.1));
  longTasks.upsert(at('two', 0.7));
  const { result, rerender } = renderHook(({ id }) => useTask(id), { initialProps: { id: 'one' } });
  act(() => longTasks.remove('one'));
  expect(result.current).toBeUndefined();
  rerender({ id: 'two' });
  act(() => longTasks.upsert(at('two', 0.8)));
  expect(result.current?.progress).toEqual({ type: 'fraction', fraction: 0.8 });
});

it('sums up everything at most 4 times a second', () => {
  const { result } = renderHook(() => useTaskSummary());
  act(() => longTasks.upsert(at('one', 0.2)));
  act(() => {
    vi.advanceTimersByTime(250);
  });
  expect(result.current).toMatchObject({ runningCount: 1, percent: 20 });
  const before = result.current;
  act(() => longTasks.upsert(at('one', 0.4)));
  act(() => longTasks.upsert(at('one', 0.6)));
  act(() => {
    vi.advanceTimersByTime(250);
  });
  expect(result.current).not.toBe(before);
  expect(result.current.percent).toBe(60);
});

it('keeps the same functions while the engine hands over new ones, and calls the newest', () => {
  const first = vi.fn();
  const second = vi.fn();
  longTasks.upsert(at('one', 0.1), { stop: first });
  const { result } = renderHook(() => useTaskActions('one'));
  const before = result.current;
  act(() => longTasks.upsert(at('one', 0.3), { stop: second }));
  expect(result.current).toBe(before);
  result.current.stop?.();
  expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
});

it('offers an action as soon as an adapter brings it, with nothing else new', () => {
  longTasks.upsert(failed('one'), {});
  const { result } = renderHook(() => useTaskActions('one'));
  expect(Object.keys(result.current)).toEqual([]);
  act(() => {
    longTasks.adopt('one', { retry: vi.fn() });
  });
  expect(Object.keys(result.current)).toEqual(['retry']);
  act(() => longTasks.remove('one'));
  expect(Object.keys(result.current)).toEqual([]);
});
