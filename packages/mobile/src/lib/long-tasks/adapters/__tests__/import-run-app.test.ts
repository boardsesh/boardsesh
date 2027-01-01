// What the row of an import reads from the app: iCloud's queue, the system's card and the copies.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ImportRun } from '../../../attempts/import-pipeline/state';

const app = vi.hoisted(() => ({
  os: 'ios',
  run: null as object | null,
  archive: null as object | null,
  items: new Map<string, object>(),
  job: null as object | null,
  isOnCard: false,
  pending: false,
  scanListeners: new Set<() => void>(),
  hasImportService: false,
  serviceListeners: new Set<() => void>(),
  hears: { run: new Set<() => void>(), archive: new Set<() => void>(), queue: new Set<() => void>() },
}));
const pipeline = vi.hoisted(() => ({ stop: vi.fn(), resume: vi.fn(async () => 'resumed') }));
const openImported = vi.hoisted(() => vi.fn());
const listenTo = vi.hoisted(() => (those: Set<() => void>) => (listener: () => void) => {
  those.add(listener);
  return () => those.delete(listener);
});
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return app.os;
    },
  },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' }, availableDiskSpace: 1e10 } }));
vi.mock('../../../attempts/import-pipeline/pipeline', () => ({
  importPipeline: {
    snapshot: () => app.run,
    subscribe: listenTo(app.hears.run),
    phases: ['linking', 'copying', 'fetching-cloud', 'matching', 'checking'],
    ...pipeline,
  },
}));
vi.mock('../../../attempts/ending-scan-engine', () => ({
  endingScan: { state: () => ({ run: { id: '7', status: 'running' } }), subscribe: () => () => {} },
}));
vi.mock('../../../background-work/shared-work', () => ({
  importWork: { isOnCard: () => app.hasImportService, onCardChange: listenTo(app.serviceListeners) },
  scanWork: { isOnCard: () => app.isOnCard, isBeginning: () => app.pending, onCardChange: listenTo(app.scanListeners) },
}));
vi.mock('../../../attempts/use-archive', () => ({ currentArchive: () => app.archive }));
vi.mock('../../../attempts/changes', async (load) => ({
  ...(await load<typeof import('../../../attempts/changes')>()),
  subscribeArchive: listenTo(app.hears.archive),
}));
vi.mock('../../../attempts/cloud-downloads', () => ({
  cloudDownloads: () => ({ queue: { current: () => ({ items: app.items }), subscribe: listenTo(app.hears.queue) } }),
}));
vi.mock('../../../attempts/import-job-state', async (load) => ({
  ...(await load<typeof import('../../../attempts/import-job-state')>()),
  importJob: () => app.job,
}));
vi.mock('../open-imported', () => ({ openImported }));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => false }));

import { longTasks } from '../../registry';
import { connectImportRun } from '../import-run';
import { publishRun } from '../run-owned-work';
import { checkingRun, runOf, videos } from './import-run-fixture';

let leave = () => {};
const row = () => longTasks.get('video-import:one');
const tell = (those: Set<() => void>) => those.forEach((listener) => listener());
const start = (run: ImportRun) => {
  app.run = run;
  leave = connectImportRun();
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(app, { os: 'ios', run: null, archive: { owner: 'alex' }, job: null, isOnCard: false });
  app.pending = false;
  app.hasImportService = false;
  app.items = new Map();
  longTasks.setOwner('alex');
});
afterEach(() => {
  leave();
  publishRun(null);
  longTasks.setOwner(null);
});

const inCloud = runOf({
  phase: 'fetching-cloud',
  videos: videos(2, 'landed'),
  progress: { ...runOf().progress, 'fetching-cloud': { done: 0, total: 2 } },
});

it('has how far iCloud is with its own videos, from the queue of the account that is here', () => {
  app.archive = null;
  start(inCloud);
  expect(row()).toBeUndefined();
  app.items = new Map([
    ['clip-0', { state: 'fetching', fraction: 0.5 }],
    ['other', { state: 'fetching', fraction: 0.9 }],
  ]);
  app.archive = { owner: 'alex' };
  tell(app.hears.archive);
  expect(app.hears.queue.size).toBe(1);
  tell(app.hears.run);
  expect(row()?.progress).toMatchObject({ phaseFraction: 0.25 });
  leave();
  expect([app.hears.queue.size, app.hears.archive.size, app.hears.run.size]).toEqual([0, 0, 0]);
});

it('updates the Working step as Android grants and withdraws the service without file progress', () => {
  app.os = 'android';
  start(runOf());
  expect(row()?.tier).toEqual({ is: 'needs-app-open' });
  app.hasImportService = true;
  tell(app.serviceListeners);
  expect(row()?.tier).toEqual({ is: 'keeps-going', via: 'foreground-service' });
  app.hasImportService = false;
  tell(app.serviceListeners);
  expect(row()?.tier).toEqual({ is: 'needs-app-open' });
  leave();
  expect(app.serviceListeners.size).toBe(0);
});

it.each([true, false])('waits for the Android scan service before promising background work (grant %s)', (granted) => {
  app.os = 'android';
  app.pending = true;
  start(checkingRun(1, 12));
  expect(row()?.tier).toEqual({ is: 'needs-app-open' });
  app.pending = false;
  app.isOnCard = granted;
  tell(app.scanListeners);
  expect(row()?.tier).toEqual(granted ? { is: 'keeps-going', via: 'system-card' } : { is: 'needs-app-open' });
});

it.each(['ios', 'android'])('reports the live scan grant on %s', (os) => {
  app.os = os;
  app.isOnCard = true;
  start(checkingRun(1, 12));
  expect(row()?.tier).toEqual({ is: 'keeps-going', via: 'system-card' });
  leave();
  app.isOnCard = false;
  start(checkingRun(1, 12));
  expect(row()?.tier).toEqual({ is: 'needs-app-open' });
});

it('offers Try again only for a copy that the import can still reach', () => {
  const failed = runOf({ phase: 'failed', videos: videos(1, 'failed', { problem: 'offline' }) });
  app.job = { owner: {}, phase: 'done', slots: [{ state: 'failed', problem: 'offline' }] };
  start(failed);
  expect(longTasks.actionNames('video-import:one')).toBe('retry,clear,open');
  longTasks.actions('video-import:one').retry?.();
  longTasks.actions('video-import:one').open?.();
  expect(pipeline.resume).toHaveBeenCalledOnce();
  expect(openImported).toHaveBeenCalledWith('done');
  leave();
  // After a restart, or once another import took its place.
  app.job = null;
  start(failed);
  expect(longTasks.actionNames('video-import:one')).toBe('clear,open');
});
