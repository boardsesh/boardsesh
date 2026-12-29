// What a board download's row says and offers in the activity sheet, from the record its adapter makes.
import { describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import {
  taskDismissActions,
  taskLook,
  taskPercent,
  taskRowActions,
  type TaskActions,
  type TaskRecord,
} from '@boardsesh/long-tasks';
import boards from '../../../../../shared/i18n/locales/en-US/boards.json';
import common from '../../../../../shared/i18n/locales/en-US/common.json';
import {
  downloadRecord,
  downloadState,
  endedDownload,
  type DownloadLook,
} from '../../../lib/long-tasks/adapters/board-download-record';
import { downloadTitle } from '../../../lib/long-tasks/adapters/board-download-words';
import type { DownloadActivity } from '../../../sync/download-activity-store';
import { taskStateLook } from '../task-state-look';
import { createTaskWords } from '../task-words';

vi.mock('react-i18next', () => ({ useTranslation: vi.fn() }));

const catalogs: Record<string, unknown> = { boards, common };
/** The English catalogues as they are. A key that is in neither throws. */
const t = ((name: string, params: Record<string, unknown> = {}) => {
  const [namespace, key] = name.includes(':') ? name.split(':') : ['common', name];
  const sentence = key
    .split('.')
    .reduce<unknown>((at, part) => (at ? Reflect.get(at, part) : undefined), catalogs[namespace]);
  if (typeof sentence !== 'string') {
    throw new Error(`no sentence for ${name}`);
  }
  return sentence.replace(/\{\{(\w+)\}\}/g, (_match, param: string) => String(params[param]));
}) as unknown as TFunction;
const words = createTaskWords(t);

const noop = () => {};
const stop: TaskActions = { stop: noop };
const ended: TaskActions = { clear: noop };

const activity = (progress: Partial<DownloadActivity['progress']>, status: DownloadActivity['status'] = 'active') =>
  ({ status, progress: { phase: 'downloading', fraction: null, ...progress } }) as DownloadActivity;

function download(changes: Partial<DownloadLook> = {}): TaskRecord {
  const look: DownloadLook = {
    request: { state: 'started' },
    activity: null,
    isOtherActive: false,
    waitsForWifi: false,
    isOffline: false,
    halt: null,
    origin: 'user',
    ...changes,
  };
  return downloadRecord(downloadState(look), look.activity, {
    scopeKey: 'kilter:1:10',
    owner: 'alex',
    title: downloadTitle('Garage'),
    origin: look.origin,
    isKeptRunning: false,
    before: undefined,
    hasMoved: true,
    now: 1,
  });
}

const row = (record: TaskRecord, offered: TaskActions) => {
  const { primary } = taskRowActions(record, offered);
  return {
    title: words.title(record),
    status: words.status(record),
    look: taskLook(record.state),
    button: primary && words.action(record, primary),
    swipe: taskDismissActions(record, offered).map((action) => words.action(record, action)),
  };
};

describe('the row of a board download', () => {
  it.each([
    ['queued', download({ request: { state: 'requested' } }), 'Waiting to start', 'queued'],
    ['downloading', download({ activity: activity({ fraction: 0.42 }) }), /^.+ · 42%$/, 'running'],
    [
      'page by page',
      download({ activity: activity({ phase: 'grades' }) }),
      boards.mobile.offline.bootstrapGrades,
      'running',
    ],
    ['without signal', download({ isOffline: true }), 'Waiting for signal', 'waiting'],
    [
      'put off until the app is open',
      download({ halt: { is: 'waiting', reason: 'app-open' } }),
      'Waiting for you to open Boardsesh',
      'queued',
    ],
    ['stopped by the system', download({ halt: { is: 'paused', by: 'system' } }), 'Paused', 'paused-system'],
    [
      'too warm',
      download({ halt: { is: 'paused', by: 'heat' } }),
      'Paused while your phone cools down',
      'paused-system',
    ],
    [
      'automatic, on mobile data',
      download({ origin: 'automatic', waitsForWifi: true }),
      'Waiting for Wi-Fi',
      'waiting',
    ],
    [
      'automatic, broken off',
      download({ origin: 'automatic', activity: activity({}, 'failed') }),
      'Waiting for Boardsesh',
      'waiting',
    ],
  ] as const)('%s: says what it does and can be stopped with its button', (_name, record, status, look) => {
    const said = row(record, stop);
    expect(said).toMatchObject({ title: 'Downloading Garage', look, button: 'Stop download', swipe: [] });
    expect(said.status).toMatch(typeof status === 'string' ? new RegExp(`^${status}$`) : status);
  });

  it('failed: can be tried again, and cleared with a swipe', () => {
    const record = download({ activity: activity({}, 'failed') });
    expect(row(record, { retry: noop, clear: noop })).toMatchObject({
      status: "Download didn't finish",
      look: 'failed',
      button: 'Try again',
      swipe: ['Clear'],
    });
  });

  it('over: says how it ended, and a stopped one can be cleared', () => {
    const done = endedDownload(download(), true, 2);
    expect(row(done, ended)).toMatchObject({ status: 'Available offline', look: 'done', button: null, swipe: [] });
    expect(taskPercent(done)).toBe(100);
    const stopped = endedDownload(download(), false, 2);
    expect(row(stopped, ended)).toMatchObject({ status: 'Stopped', look: 'stopped', button: 'Clear', swipe: [] });
    expect(taskStateLook(taskLook(stopped.state)).tone).not.toBe('error');
  });

  it('put off: asks to keep the app open, and has no Resume because it goes on by itself', () => {
    const record = download({ halt: { is: 'waiting', reason: 'app-open' } });
    expect(words.capability(record)).toBe('Keep Boardsesh open until this finishes.');
    expect(taskRowActions(record, stop)).toEqual({ primary: 'stop', secondary: null });
  });
});
