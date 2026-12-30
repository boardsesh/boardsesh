// @vitest-environment jsdom
// A tap on the offline switch, down to the native module: the app's own stores, adapter, policy and hold.
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { fakeNativeWork } from '../../../background-work/__tests__/fake-native-work';

const flag = vi.hoisted(() => ({ isOn: false }));
const phone = vi.hoisted(() => ({
  os: 'ios',
  currentState: 'active',
  listeners: new Set<(state: string) => void>(),
  work: null as unknown,
}));
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.currentState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, saved: string) => void disk.set(key, saved),
    remove: (key: string) => disk.delete(key),
    clearAll: () => disk.clear(),
    getAllKeys: () => [...disk.keys()],
  }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params: Record<string, unknown> = {}) => [key, ...Object.values(params)].join(' '),
  }),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'request' }));
vi.mock('../../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../../offline/turn-off-offline-board', () => ({ turnOffOfflineBoard: vi.fn() }));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../../../../../modules/background-work/src/index', async () => {
  const { fakeNativeWork: create } = await import('../../../background-work/__tests__/fake-native-work');
  const work = create();
  phone.work = work;
  return { ...work.native, keepsCutGoing: () => false };
});
vi.mock('../../../video-post/use-posting-now', () => ({
  postingRun: { now: () => null, subscribe: () => () => {}, onDone: () => () => {} },
}));
vi.mock('../../../video-post/video-posts', () => ({ videoPosts: { getState: () => ({ posts: [] }) } }));
vi.mock('../../../video-post/card-run', () => ({
  cardRun: { now: () => null, subscribe: () => () => {}, uploads: () => [], views: () => [] },
}));
vi.mock('../../../../notifications/posted-video-notice', () => ({ showPostedNotice: vi.fn() }));
const notified = vi.hoisted(() => vi.fn<(words: { title: string; body?: string }) => Promise<void>>(async () => {}));
vi.mock('../../../../notifications/download-done-notice', () => ({ showDownloadDoneNotice: notified }));
const general = vi.hoisted(() => vi.fn());
vi.mock('../../../../notifications/ended-task-notice', () => ({
  maySayNotices: async () => true,
  showEndedTaskNotice: general,
  dismissEndedTaskNotice: vi.fn(),
}));
vi.mock('../../../../notifications/scan-done-notice', () => ({ showScanDoneNotice: vi.fn() }));

import { setBackgroundHold, shouldYield, type ScopeDownloadProgress } from '@boardsesh/offline-sync';
import { deferToForeground } from '../../../../../../shared/offline-sync/src/mutation-queue/background-guard';
import {
  requestDownload,
  resetDownloadLifecycle,
  setDownloadLifecycleOwner,
  transitionDownload,
} from '../../../../offline/download-lifecycle';
import { trackAppAway } from '../../../../offline/background-hold';
import { clearUserStartedDownload, markUserStartedDownload } from '../../../../offline/download-keep-awake-store';
import { resetAllSettings, setOfflineBoardEnabled } from '../../../../settings';
import {
  getDownloadActivity,
  noteDownloadActivity,
  resetDownloadActivity,
  subscribeDownloadActivity,
} from '../../../../sync/download-activity-store';
import { connectBoardDownloads } from '../../adapters/board-download';
import { EndedTaskNotices } from '../../notices/EndedTaskNotices';
import { longTasks } from '../../registry';
import { BackgroundPolicy } from '../BackgroundPolicy';

const KILTER = 'kilter:1:10';
const SCOPE = { boardType: 'kilter', layoutId: 1, sizeId: 10 };
const system = phone.work as ReturnType<typeof fakeNativeWork>;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const row = () => longTasks.get(`board-download:${KILTER}`);
const card = () => system.native.update.mock.lastCall?.[0];
let leave = () => {};

async function openApp(isOn: boolean, os = 'ios') {
  flag.isOn = isOn;
  phone.os = os;
  leave = connectBoardDownloads();
  render(
    <>
      <EndedTaskNotices />
      <BackgroundPolicy />
    </>,
  );
  await settle();
}
async function turnOn(trigger: 'toggle' | 'auto-download-all') {
  setOfflineBoardEnabled(SCOPE, true, { trigger });
  if (trigger === 'toggle') {
    markUserStartedDownload(KILTER);
  }
  await settle();
}
async function frame(change: Partial<ScopeDownloadProgress>) {
  transitionDownload(requestDownload(KILTER, 'toggle'), 'started');
  noteDownloadActivity({
    phase: 'bootstrap',
    currentTable: KILTER,
    documentsProcessed: 0,
    download: {
      scopeKey: KILTER,
      phase: 'downloading',
      fraction: null,
      wireBytes: null,
      wireBytesDone: null,
      queuedScopes: 0,
      ...change,
    },
  });
  await settle();
}
async function complete() {
  clearUserStartedDownload(KILTER);
  transitionDownload(requestDownload(KILTER, 'toggle'), 'completed', { completionSource: 'download' });
  await settle();
  await settle();
}
async function go(state: 'active' | 'background') {
  phone.currentState = state;
  trackAppAway(state === 'background');
  phone.listeners.forEach((listener) => listener(state));
  await settle();
}

beforeEach(() => {
  longTasks.setOwner('alex');
  setDownloadLifecycleOwner('alex');
});
afterEach(async () => {
  await go('active');
  cleanup();
  leave();
  resetDownloadLifecycle();
  resetDownloadActivity();
  resetAllSettings();
  longTasks.forgetAccounts();
  await settle();
  vi.clearAllMocks();
});

describe('with the flag off', () => {
  it.each(['ios', 'android'])('asks for no card, and the sync stops as it always has (%s)', async (os) => {
    await openApp(false, os);
    await turnOn('toggle');
    await frame({ fraction: 0.4 });
    await go('background');
    expect(system.native.begin).not.toHaveBeenCalled();
    expect([shouldYield(), shouldYield(KILTER)]).toEqual([true, true]);
    // The floating pill, which is only there with the flag off, and My boards read this.
    expect(getDownloadActivity()).toMatchObject({ status: 'active', progress: { fraction: 0.4 } });
  });
});

it.each([false, true])('draws My boards only for what it shows, also in a long percent (flag %s)', async (isOn) => {
  // Before the app is there: the adapter keeps the clock it starts with.
  const startedAt = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
  await openApp(isOn);
  await turnOn('toggle');
  await frame({ fraction: 0.4, wireBytesDone: 1 });
  const drawn = vi.fn();
  const stopDrawing = subscribeDownloadActivity(drawn);
  const tickedAt = longTasks.tickedAt(row()?.id ?? '');
  clock.mockReturnValue(startedAt + 11_000);
  await frame({ fraction: 0.4001, wireBytesDone: 2 });
  clock.mockRestore();
  stopDrawing();
  expect(drawn).not.toHaveBeenCalled();
  expect(longTasks.tickedAt(row()?.id ?? '') !== tickedAt).toBe(isOn);
});

describe('with the flag on', () => {
  it('has one card that follows the row, and goes on with the phone locked until it is done', async () => {
    await openApp(true);
    await turnOn('toggle');
    expect(system.native.begin).toHaveBeenCalledOnce();
    expect(row()).toMatchObject({ origin: 'user', tier: { is: 'keeps-going', via: 'system-card' } });
    await frame({ fraction: 0.42 });
    expect(card()).toMatchObject({
      title: 'common:longTasks.boardDownload Kilter',
      subtitle: 'backgroundWork.percent 42',
      tapUrl: 'com.boardsesh.app://boards/manage',
      action: { kind: 'stop', label: 'mobile.longTasks.actions.stop.download' },
    });
    await go('background');
    expect(shouldYield(KILTER)).toBe(false);
    await complete();
    expect(row()?.state.is).toBe('done');
    expect(system.native.end).toHaveBeenCalledWith(true);
    expect(shouldYield()).toBe(true);
  });

  it('says once that the board is there to a climber who is away, and ends the card after that', async () => {
    let phoneHasIt = () => {};
    notified.mockImplementationOnce(() => new Promise<void>((resolve) => (phoneHasIt = resolve)));
    const startedAt = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    await openApp(true);
    await turnOn('toggle');
    await frame({ fraction: 0.4 });
    await go('background');
    // Long enough for the general notice to tell it as well.
    clock.mockReturnValue(startedAt + 60_000);
    await complete();
    expect(notified).toHaveBeenCalledExactlyOnceWith({
      title: 'longTasks.boardDownloaded',
      body: 'longTasks.boardDownloadedNamed Kilter',
    });
    expect(row()).toMatchObject({ state: { is: 'done' }, notifyOnDone: 'never' });
    expect(system.native.end).not.toHaveBeenCalled();
    phoneHasIt();
    await settle();
    expect(system.native.end).toHaveBeenCalledExactlyOnceWith(true);
    clock.mockRestore();
    await go('active');
    expect(notified).toHaveBeenCalledOnce();
    expect(general).not.toHaveBeenCalled();
  });

  it.each([
    ['one they watched', 'toggle', async () => complete()],
    [
      'one nobody asked for',
      'auto-download-all',
      async () => {
        await go('background');
        await complete();
      },
    ],
    [
      'one that broke off',
      'toggle',
      async () => {
        await go('background');
        transitionDownload(requestDownload(KILTER, 'toggle'), 'failed', { reason: 'network' });
        await settle();
      },
    ],
  ] as const)('says nothing about %s', async (_name, trigger, ends) => {
    await openApp(true);
    await turnOn(trigger);
    await frame({ fraction: 0.4 });
    await ends();
    expect(notified).not.toHaveBeenCalled();
    expect(general).not.toHaveBeenCalled();
  });

  it('puts off a download whose next step needs the app, and goes on when it is back', async () => {
    await openApp(true);
    await turnOn('toggle');
    await frame({ phase: 'unpacking', fraction: 0.5 });
    await go('background');
    expect(shouldYield(KILTER)).toBe(false);
    deferToForeground(KILTER);
    await settle();
    await settle();
    expect(row()).toMatchObject({ state: { is: 'waiting', reason: 'app-open' }, tier: { is: 'needs-app-open' } });
    expect(system.native.end).toHaveBeenCalled();
    setBackgroundHold(new Set([KILTER]));
    expect(shouldYield()).toBe(true);
    await go('active');
    expect(row()?.state.is).toBe('running');
  });

  it('says that the app has to stay open where the phone has no card', async () => {
    system.native.isAvailable.mockReturnValue(false);
    await openApp(true, 'android');
    await turnOn('toggle');
    await frame({ fraction: 0.4 });
    expect(row()?.tier).toEqual({ is: 'needs-app-open' });
    await go('background');
    expect(row()?.state).toEqual({ is: 'paused', by: 'system' });
    expect(shouldYield()).toBe(true);
    system.native.isAvailable.mockReturnValue(true);
  });

  it('gives an automatic download no card, no hold and no place in the count', async () => {
    await openApp(true);
    await turnOn('auto-download-all');
    expect(row()).toMatchObject({ origin: 'automatic', state: { is: 'waiting', reason: 'wifi' } });
    await frame({ fraction: 0.4 });
    expect(row()?.state.is).toBe('running');
    expect(longTasks.summary().runningCount).toBe(0);
    await go('background');
    expect(system.native.begin).not.toHaveBeenCalled();
    expect(shouldYield()).toBe(true);
  });

  it('tells Android the bytes while it downloads, and none while it unpacks', async () => {
    await openApp(true, 'android');
    await turnOn('toggle');
    expect(system.native.begin.mock.lastCall?.[0].transfer).toEqual({ total: null, sent: 0 });
    await frame({ fraction: 0.4, wireBytes: 1000, wireBytesDone: 400 });
    expect(card()?.transfer).toEqual({ total: 1000, sent: 400 });
    await frame({ phase: 'unpacking', fraction: 0.6 });
    expect(card()?.transfer).toBeUndefined();
  });

  it('moves the bar with every page where the row has no number', async () => {
    await openApp(true);
    await turnOn('toggle');
    await frame({ phase: 'finishing', fraction: 0.5 });
    const before = card()?.fraction ?? 0;
    for (let page = 1; page <= 5; page += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      await frame({ phase: 'finishing', rowsProcessed: page * 500 });
    }
    expect(row()?.progress).toEqual({ type: 'unknown' });
    expect(card()?.fraction).toBeGreaterThan(before);
    expect(card()?.fraction).toBeLessThan(0.95);
  });
});
