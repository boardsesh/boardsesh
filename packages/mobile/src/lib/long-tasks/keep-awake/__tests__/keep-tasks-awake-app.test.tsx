// @vitest-environment jsdom
// The screen is held for the engines' own work, as the app mounts it.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { scanRun } from '../../../attempts/scan-run';
import { whileCutting } from '../../../video-post/cutting';
import { KeepTasksAwake } from '../KeepTasksAwake';

const open = () => render(<KeepTasksAwake />);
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

describe('the screen while long tasks run', () => {
  it('holds the screen for a check and a download, each once and each until its end', () => {
    open();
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
    const { unmount } = open();
    const endScan = beginScan();
    setDownload(true);
    unmount();
    expect(screen.holds).toEqual([]);
    endScan();
  });

  it('lets go in the background, and holds on again after it', () => {
    open();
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
    open();
    let fail = () => {};
    const cut = whileCutting(() => new Promise<void>((_resolve, reject) => (fail = () => reject(new Error('full')))));
    expect(screen.holds).toEqual(['video-post']);
    fail();
    await expect(cut).rejects.toThrow('full');
    expect(screen.holds).toEqual([]);
  });

  it('holds on while a video comes from iCloud, and lets go when the account leaves', () => {
    open();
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
