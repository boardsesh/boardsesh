// @vitest-environment jsdom
// With the flag off each component holds the screen for its own work, as it always did. With it on the policy does, by
// the same engines and under the same names, and never both.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ isOn: false }));
const phone = vi.hoisted(() => ({ currentState: 'active', listeners: new Set<(state: string) => void>() }));
const screen = vi.hoisted(() => ({ holds: [] as string[] }));
const download = vi.hoisted(() => ({ isActive: false, listeners: new Set<() => void>() }));
const cloud = vi.hoisted(() => ({
  archive: null as object | null,
  items: new Map<string, { state: string }>(),
  archiveListeners: new Set<() => void>(),
  queueListeners: new Set<() => void>(),
}));
const listenTo = vi.hoisted(() => (listeners: Set<() => void>) => (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
});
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
  Platform: { OS: 'android' },
}));
// Two holds under one name would hide here, so each is counted.
vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async (tag: string) => void screen.holds.push(tag),
  deactivateKeepAwake: async (tag: string) => {
    screen.holds = screen.holds.filter((held) => held !== tag);
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../../../background-work/shared-work', () => ({ scanWork: {} }));
vi.mock('../../../attempts/keep-scan-running', () => ({ keepScanRunning: vi.fn() }));
vi.mock('../../../../notifications/scan-done-notice', () => ({ showScanDoneNotice: vi.fn() }));
vi.mock('../../../../offline/download-keep-awake-store', () => ({
  isDownloadKeepAwakeActive: () => download.isActive,
  subscribeDownloadKeepAwake: listenTo(download.listeners),
}));
vi.mock('../../../attempts/changes', () => ({ subscribeArchive: listenTo(cloud.archiveListeners) }));
vi.mock('../../../attempts/use-archive', () => ({ currentArchive: () => cloud.archive }));
vi.mock('../../../attempts/cloud-downloads', () => ({
  cloudDownloads: () => ({
    queue: { current: () => ({ items: cloud.items }), subscribe: listenTo(cloud.queueListeners) },
  }),
}));

import { KeepScanRunning } from '../../../../components/attempts/KeepScanRunning';
import { OfflineDownloadKeepAwake } from '../../../../components/offline-download-keep-awake';
import { scanRun } from '../../../attempts/scan-run';
import { whileCutting } from '../../../video-post/cutting';
import { KeepTasksAwake } from '../KeepTasksAwake';

const open = (isOn: boolean) => {
  flag.isOn = isOn;
  return render(
    <>
      <KeepTasksAwake />
      <KeepScanRunning />
      <OfflineDownloadKeepAwake />
    </>,
  );
};
const setDownload = (isActive: boolean) =>
  act(() => {
    download.isActive = isActive;
    download.listeners.forEach((listener) => listener());
  });
const go = (state: string) =>
  act(() => {
    phone.currentState = state;
    phone.listeners.forEach((listener) => listener(state));
  });
const beginScan = () => {
  let run = Symbol('none');
  act(() => {
    run = scanRun.begin({ checked: 0, total: 2 });
  });
  return () => act(() => scanRun.end(run, { finished: false, checked: 1, likely: 0 }));
};

beforeEach(() => {
  phone.currentState = 'active';
  screen.holds = [];
  download.isActive = false;
  cloud.archive = null;
  cloud.items = new Map();
});
afterEach(cleanup);

describe.each([false, true])('with the flag on: %s', (isOn) => {
  it('holds the screen for a check and a download, each once and each until its end', () => {
    open(isOn);
    expect(screen.holds).toEqual([]);
    const endScan = beginScan();
    setDownload(true);
    expect([...screen.holds].sort()).toEqual(['ending-scan', 'offline-download']);
    endScan();
    expect(screen.holds).toEqual(['offline-download']);
    setDownload(false);
    expect(screen.holds).toEqual([]);
  });

  it('leaves nothing held when the app closes its screens', () => {
    const { unmount } = open(isOn);
    const endScan = beginScan();
    setDownload(true);
    unmount();
    expect(screen.holds).toEqual([]);
    endScan();
  });
});

describe('with the flag on', () => {
  it('lets go in the background, and holds on again after it', () => {
    open(true);
    const endScan = beginScan();
    go('inactive');
    expect(screen.holds).toEqual(['ending-scan']);
    go('background');
    expect(screen.holds).toEqual([]);
    go('active');
    expect(screen.holds).toEqual(['ending-scan']);
    endScan();
  });

  it('holds on while a copy is made for a post, also one that fails', async () => {
    open(true);
    let fail = () => {};
    const cut = whileCutting(() => new Promise<void>((_resolve, reject) => (fail = () => reject(new Error('full')))));
    expect(screen.holds).toEqual(['video-post']);
    fail();
    await expect(cut).rejects.toThrow('full');
    expect(screen.holds).toEqual([]);
  });

  it('holds on while a video comes from iCloud, and lets go when the account leaves', () => {
    open(true);
    const tell = (listeners: Set<() => void>) => act(() => listeners.forEach((listener) => listener()));
    cloud.archive = {};
    tell(cloud.archiveListeners);
    cloud.items = new Map([['a', { state: 'waiting' }]]);
    tell(cloud.queueListeners);
    expect(screen.holds).toEqual([]);
    cloud.items = new Map([['a', { state: 'fetching' }]]);
    tell(cloud.queueListeners);
    expect(screen.holds).toEqual(['icloud-videos']);
    cloud.archive = null;
    tell(cloud.archiveListeners);
    expect(screen.holds).toEqual([]);
    expect(cloud.queueListeners.size).toBe(0);
  });
});
