import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  archive: null as object | null,
  listeners: new Set<() => void>(),
  run: null as { id: string } | null,
  state: null as object | null,
}));
const openImported = vi.hoisted(() => vi.fn());
vi.mock('../../../attempts/changes', () => ({
  subscribeArchive: (listener: () => void) => {
    app.listeners.add(listener);
    return () => app.listeners.delete(listener);
  },
}));
vi.mock('../../../attempts/use-archive', () => ({ currentArchive: () => app.archive }));
vi.mock('../../../attempts/import-pipeline/pipeline', () => ({ importPipeline: { snapshot: () => app.run } }));
vi.mock('../../registry', () => ({ longTasks: { get: () => (app.state ? { state: app.state } : undefined) } }));
vi.mock('../open-imported', () => ({ openImported }));
vi.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' }, availableDiskSpace: 1e10 } }));

import { openImportRun } from '../open-import-run';

beforeEach(() => {
  vi.useFakeTimers();
  openImported.mockReset();
  app.listeners.clear();
  Object.assign(app, { archive: {}, run: null, state: null });
});
afterEach(() => {
  vi.useRealTimers();
});

it('opens where the import is now, or where the message said when there is none', async () => {
  await openImportRun('check');
  Object.assign(app, { run: { id: 'one' }, state: { is: 'done' } });
  await openImportRun('check');
  expect(openImported.mock.calls).toEqual([['check'], ['done']]);
});

it('waits for the videos of an app that the tap started, and not for ever', async () => {
  app.archive = null;
  const opening = openImportRun('check');
  app.listeners.forEach((listener) => listener());
  await vi.advanceTimersByTimeAsync(1000);
  expect(openImported).not.toHaveBeenCalled();
  app.archive = {};
  app.listeners.forEach((listener) => listener());
  await opening;
  expect(openImported).toHaveBeenCalledOnce();
  expect(app.listeners.size).toBe(0);
  app.archive = null;
  const never = openImportRun('check');
  await vi.advanceTimersByTimeAsync(10_000);
  await never;
  expect(app.listeners.size).toBe(0);
});
