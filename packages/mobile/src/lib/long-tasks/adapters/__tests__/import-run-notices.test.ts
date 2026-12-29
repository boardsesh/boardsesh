import type { TaskRecord } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { task } from '../../__tests__/task-fixture';

const app = vi.hoisted(() => ({
  state: 'background',
  run: null as { id: string } | null,
  scan: null as { id: string; status: string } | null,
}));
const notify = vi.hoisted(() => ({ permission: vi.fn(), schedule: vi.fn(), ask: vi.fn() }));
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return app.state;
    },
  },
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, saved: string) => void disk.set(key, saved),
  }),
}));
vi.mock('expo-notifications', () => ({
  getPermissionsAsync: notify.permission,
  scheduleNotificationAsync: notify.schedule,
  requestPermissionsAsync: notify.ask,
}));
vi.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' }, availableDiskSpace: 1e10 } }));
vi.mock('../../../../components/attempts/open-review', () => ({ importSteps: ['working', 'check', 'done'] }));
vi.mock('../../../attempts/import-pipeline/pipeline', () => ({ importPipeline: { snapshot: () => app.run } }));
vi.mock('../../../attempts/ending-scan-engine', () => ({ endingScan: { state: () => ({ run: app.scan }) } }));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => false }));

import { showScanDoneNotice } from '../../../../notifications/scan-done-notice';
import { hasOwnNotice } from '../../notices/own-notice';
import { watchEndedTasks } from '../../notices/watch-ended-tasks';
import { longTasks } from '../../registry';
import { connectImportNotices, importNoticeWords, lastTold } from '../import-run-notices';
import { importRunFacts } from '../import-run-record';
import { publishRun } from '../run-owned-work';
import { around, checkingRun, matched, runOf, videos } from './import-run-fixture';

const t = ((key: string, params?: object) => `${key} ${JSON.stringify(params ?? {})}`) as unknown as TFunction<'video'>;
let leave = () => {};
const rowOf = (run: ReturnType<typeof runOf>): TaskRecord => {
  const now = Date.now();
  return { ...importRunFacts(run, around()), owner: 'alex', createdAt: now - 60_000, updatedAt: now };
};
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  vi.clearAllMocks();
  disk.clear();
  Object.assign(app, { state: 'background', run: null, scan: null });
  notify.permission.mockResolvedValue({ status: 'granted' });
  notify.schedule.mockResolvedValue('id');
  longTasks.setOwner('alex');
  leave = connectImportNotices(() => t);
});
afterEach(() => {
  leave();
  publishRun(null);
  longTasks.setOwner(null);
});

const lookAt = runOf({ phase: 'needs-look', videos: videos(12, 'landed'), match: matched(3) });

it('is told once at its end, with the general notice at work too', async () => {
  const say = vi.fn();
  const leaveGeneral = watchEndedTasks({
    tasks: longTasks,
    isAway: () => true,
    hasPermission: () => true,
    hasOwnNotice,
    say,
    takeBack: vi.fn(),
  });
  longTasks.upsert(rowOf(runOf()));
  longTasks.upsert(rowOf(runOf({ phase: 'ready', videos: videos(12, 'landed'), match: matched(0) })));
  await settle();
  leaveGeneral();
  expect(say).not.toHaveBeenCalled();
  expect(notify.schedule).toHaveBeenCalledOnce();
});

it('says once what its row says, leads to the videos to check, and never asks for permission', async () => {
  longTasks.upsert(rowOf(runOf()));
  longTasks.upsert(rowOf(lookAt));
  await settle();
  expect(notify.schedule).toHaveBeenCalledExactlyOnceWith({
    content: {
      title: expect.stringContaining('bulk.run.readyNeedLook'),
      data: { type: 'video_import_done', step: 'check' },
    },
    trigger: null,
  });
  expect(notify.ask).not.toHaveBeenCalled();
  expect([...disk.values()]).toEqual(['video-import:one']);
  // They looked at them.
  longTasks.upsert(rowOf(runOf({ phase: 'ready', videos: videos(12, 'landed'), match: matched(0) })));
  await settle();
  expect(notify.schedule).toHaveBeenCalledOnce();
  // The app started again, and the run goes on to its end.
  leave();
  longTasks.remove('video-import:one');
  leave = connectImportNotices(() => t);
  longTasks.upsert(rowOf(runOf()));
  longTasks.upsert(rowOf(runOf({ phase: 'ready', videos: videos(12, 'landed'), match: matched(0) })));
  await settle();
  expect(notify.schedule).toHaveBeenCalledOnce();
});

it('says nothing in the app or behind Control Centre', async () => {
  for (const state of ['active', 'inactive']) {
    app.state = state;
    longTasks.upsert(rowOf(runOf()));
    longTasks.upsert(rowOf(lookAt));
    await settle();
  }
  expect(notify.schedule).not.toHaveBeenCalled();
});

it('speaks for the check that is one of its steps, and holds its card until that is out', async () => {
  const run = checkingRun(12, 12);
  Object.assign(app, { run, scan: { id: '7', status: 'running' } });
  publishRun(run);
  longTasks.upsert(rowOf(run));
  let isLetGo = false;
  const waiting = showScanDoneNotice({ title: '12 videos are checked' }).then(() => {
    isLetGo = true;
  });
  await settle();
  // The import is still at it, on the card, so nothing is said.
  expect(isLetGo).toBe(false);
  expect(notify.schedule).not.toHaveBeenCalled();
  longTasks.upsert(rowOf(lookAt));
  await waiting;
  expect(notify.schedule).toHaveBeenCalledOnce();
  expect(notify.schedule.mock.calls[0][0].content.data.type).toBe('video_import_done');
  // The import can be through before the check says that it is done.
  Object.assign(app, { run: lookAt, scan: { id: '7', status: 'done' } });
  publishRun(lookAt);
  await showScanDoneNotice({ title: '12 videos are checked' });
  expect(notify.schedule).toHaveBeenCalledOnce();
});

it('leaves a check that the review started its own message', async () => {
  Object.assign(app, { run: lookAt, scan: { id: '8', status: 'done' } });
  publishRun(lookAt);
  await showScanDoneNotice({ title: '3 videos are checked' });
  expect(notify.schedule.mock.calls[0][0].content.title).toBe('3 videos are checked');
});

it('gives the reason when nothing came in, and has no words for a row it does not know', () => {
  const failed = rowOf(runOf({ phase: 'failed', videos: videos(2, 'failed', { problem: 'offline' }) }));
  expect(importNoticeWords(t, failed)?.body).toContain('bulk.arriving.offline');
  expect(importNoticeWords(t, task('one'))).toBeNull();
});

it('still remembers with storage that fails', () => {
  const told = lastTold(() => {
    throw new Error('no storage');
  });
  expect(told.has('one')).toBe(false);
  told.add('one');
  expect(told.has('one')).toBe(true);
});
