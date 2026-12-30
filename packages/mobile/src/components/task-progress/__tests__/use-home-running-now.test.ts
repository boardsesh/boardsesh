// @vitest-environment jsdom
// Home's row next to the import's own card, on the app's real registry.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskRecord } from '@boardsesh/long-tasks';

const pipeline = vi.hoisted(() => ({
  run: null as { id: string; picked: number; phase?: string } | null,
  listeners: new Set<() => void>(),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: () => {}, remove: () => {}, getAllKeys: () => [] }),
}));
vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('react-i18next', () => {
  const t = (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ');
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => true }));
vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({
  importPipeline: {
    snapshot: () => pipeline.run,
    subscribe: (listener: () => void) => {
      pipeline.listeners.add(listener);
      return () => pipeline.listeners.delete(listener);
    },
  },
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ currentArchive: () => ({ key: 'mine' }) }));
vi.mock('../../../lib/long-tasks/adapters/import-run-record', () => ({
  runTaskId: ({ id }: { id: string }) => `video-import:${id}`,
}));
vi.mock('../task-words', () => {
  const words = {
    title: ({ title }: TaskRecord) => title.key,
    status: ({ state }: TaskRecord) => state.is,
    capability: () => 'open',
  };
  return { useTaskWords: () => words };
});

import { longTasks } from '../../../lib/long-tasks/registry';
import { hiddenImportCard } from '../../../lib/attempts/hidden-import-card';
import { useHomeRunningNow } from '../use-home-running-now';

const task = (id: string, changes: Partial<TaskRecord> = {}): TaskRecord => ({
  id,
  kind: 'video-post',
  owner: 'alex',
  title: { namespace: 'video', key: id },
  progress: { type: 'fraction', fraction: 0.5 },
  state: { is: 'running' },
  tier: { is: 'needs-app-open' },
  origin: 'user',
  canStop: true,
  canPause: false,
  confirmStop: false,
  home: { path: '/you' },
  notifyOnDone: 'never',
  createdAt: 1,
  updatedAt: 1,
  ...changes,
});
const importTask = task('video-import:run', { kind: 'video-import', createdAt: 0 });
// The summary is told at most every so often.
const settle = () => act(() => void vi.advanceTimersByTime(5_000));
const row = () => {
  settle();
  return renderHook(() => useHomeRunningNow()).result;
};

beforeEach(() => {
  vi.useFakeTimers();
  longTasks.forgetAccounts();
  longTasks.setOwner('alex');
  pipeline.run = null;
  hiddenImportCard.forget();
});
afterEach(() => {
  vi.useRealTimers();
});

it('leaves the import to its card, and names the other task alone', () => {
  longTasks.upsert(importTask);
  longTasks.upsert(task('post'));
  expect(row().current?.title).toContain('video-import:run');
  pipeline.run = { id: 'run', picked: 3, phase: 'needs-look' };
  expect(row().current?.title).toBe('post');
  act(() => longTasks.remove('post'));
  settle();
  expect(row().current).toBeNull();
  // The tab's ring reads this one, and still has the import.
  expect(longTasks.summary().runningCount).toBe(1);
});

it.each([
  ['with no import', null],
  ['while the picker of the next one is open', { id: 'next', picked: 0 }],
])('has every task %s', (_, run) => {
  longTasks.upsert(importTask);
  pipeline.run = run;
  expect(row().current?.title).toBe('video-import:run');
});

it('hears of an import that starts', () => {
  longTasks.upsert(importTask);
  const shown = row();
  expect(shown.current).not.toBeNull();
  pipeline.run = { id: 'run', picked: 3, phase: 'needs-look' };
  act(() => pipeline.listeners.forEach((listener) => listener()));
  expect(shown.current).toBeNull();
});

it('says nothing of an import whose card they hid, until that goes on', () => {
  longTasks.upsert(importTask);
  pipeline.run = { id: 'run', picked: 3, phase: 'needs-look' };
  const shown = row();
  act(() => hiddenImportCard.hide('mine', 'run'));
  expect(shown.current).toBeNull();
  pipeline.run = { id: 'run', picked: 3, phase: 'copying' };
  act(() => pipeline.listeners.forEach((listener) => listener()));
  expect(shown.current?.title).toBe('video-import:run');
});
