import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A share that starts the app, or comes in while it starts, against an update that is ready to restart it.
const { phone, reloadAsync, flush, track, reportHandledError } = vi.hoisted(() => ({
  phone: { os: 'android', hasShare: false, address: null as string | null },
  reloadAsync: vi.fn(async () => {}),
  flush: vi.fn(async () => {}),
  track: vi.fn(),
  reportHandledError: vi.fn(),
}));

vi.mock('expo-updates', () => ({
  isEnabled: true,
  isEmbeddedLaunch: true,
  isEmergencyLaunch: false,
  runtimeVersion: 'this-build',
  updateId: 'embedded-update',
  latestContext: {
    isStartupProcedureRunning: false,
    isChecking: false,
    isDownloading: false,
    isUpdateAvailable: true,
    isUpdatePending: true,
    restartCount: 0,
    sequenceNumber: 3,
    downloadProgress: 1,
    downloadedManifest: { id: 'next-update' },
  },
  addUpdatesStateChangeListener: () => ({ remove() {} }),
  reloadAsync,
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
  AppState: { currentState: 'active' },
}));
// Swift always answers false here, whatever was shared.
vi.mock('expo-share-intent', () => ({
  ShareIntentModule: { hasShareIntent: () => phone.os === 'android' && phone.hasShare },
}));
vi.mock('expo-linking', () => ({ getLinkingURL: () => phone.address }));
vi.mock('../anonymous-ota-health', () => ({
  reportAnonymousOtaLaunch: (properties: unknown) => {
    track(properties);
    return flush();
  },
}));
vi.mock('../error-reporting', () => ({ reportHandledError, addErrorBreadcrumb: vi.fn() }));
vi.mock('../preference-store', () => ({
  getPreference: async () => null,
  setPreference: async () => {},
  removePreference: async () => {},
}));
vi.mock('../connectivity/connectivity-store', () => ({
  refreshDeviceState: async () => {},
  getConnectivitySnapshot: () => ({ device: 'online', deviceReachability: 'reachable', offlineMode: false }),
}));
vi.mock('../ota-channel-override-cleanup-run', () => ({
  runChannelOverrideCleanupOnce: async () => ({ staleOverrideActive: false }),
}));
vi.mock('../qa/qa-surf', () => ({
  captureOtaReloadReceipt: () => ({ target: { kind: 'update', id: 'next-update' } }),
  isOtaReloadReceiptCurrent: () => true,
  waitForOtaUpdatesIdle: async () => {},
}));

import {
  getLaunchUpdateGateFlags,
  notifyLaunchUpdateAuthReady,
  resetLaunchUpdateGateForTests,
  startLaunchUpdateGate,
} from '../launch-update-gate-store';
import { resetLaunchReloadWindowForTests } from '../launch-reload-window';
import { resetOtaOperationOwnerForTests } from '../ota-operation-owner';
import { forgetSharedVideo, putSharedVideo } from '../share-video/shared-video-store';

/** What the share extension of the iPhone app opens it with. */
const sharedFromIphone = (kind: 'weburl' | 'media') =>
  `com.boardsesh.app://dataUrl=com.boardsesh.appShareKey?nonce=1#${kind}`;
const pass = (milliseconds: number) => vi.advanceTimersByTimeAsync(milliseconds);
const startCopying = () =>
  putSharedVideo({ id: 'one', arrivedMs: 0, stage: { kind: 'copying' }, isUnclaimed: false, isOpened: false });
const isOpen = () => getLaunchUpdateGateFlags().resolved;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetOtaOperationOwnerForTests();
  resetLaunchUpdateGateForTests();
  resetLaunchReloadWindowForTests();
  forgetSharedVideo('one');
  phone.os = 'android';
  phone.hasShare = false;
  phone.address = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('an update that is ready while a share comes in', () => {
  it('restarts the app when nothing was shared', async () => {
    startLaunchUpdateGate({ development: false });
    notifyLaunchUpdateAuthReady();
    await pass(0);
    expect([reloadAsync.mock.calls.length, isOpen()]).toEqual([1, false]);
  });

  it('waits for the next start when a share started the app on Android, and holds nothing up', async () => {
    phone.hasShare = true;
    startLaunchUpdateGate({ development: false });
    // JS asks for the share before auth lets the gate decide, and from then on native has nothing left of it.
    phone.hasShare = false;
    await pass(0);
    expect(isOpen()).toBe(true);
    notifyLaunchUpdateAuthReady();
    await pass(20_000);
    expect(reloadAsync).not.toHaveBeenCalled();
    expect(track.mock.calls).toEqual([[expect.objectContaining({ outcome: 'skipped_share' })]]);
  });

  it.each(['weburl', 'media'] as const)(
    'waits for the next start when a share (%s) started an iPhone',
    async (kind) => {
      phone.os = 'ios';
      phone.address = sharedFromIphone(kind);
      startLaunchUpdateGate({ development: false });
      await pass(0);
      expect(isOpen()).toBe(true);
      notifyLaunchUpdateAuthReady();
      await pass(20_000);
      expect(reloadAsync).not.toHaveBeenCalled();
      expect(track.mock.calls).toEqual([[expect.objectContaining({ outcome: 'skipped_share' })]]);
    },
  );

  it.each([null, 'https://www.boardsesh.com/join/abc', 'com.boardsesh.app://wall'])(
    'restarts an iPhone that was opened with %s',
    async (address) => {
      phone.os = 'ios';
      phone.address = address;
      startLaunchUpdateGate({ development: false });
      notifyLaunchUpdateAuthReady();
      await pass(0);
      expect([reloadAsync.mock.calls.length, isOpen()]).toEqual([1, false]);
    },
  );

  it.each([
    ['ios', () => (phone.address = sharedFromIphone('weburl'))],
    ['android', () => (phone.hasShare = true)],
  ])('sees a link that comes in before JS asks, while the gate waits (%s)', async (os, share) => {
    phone.os = os;
    startLaunchUpdateGate({ development: false });
    await pass(0);
    expect(isOpen()).toBe(false);
    share();
    notifyLaunchUpdateAuthReady();
    await pass(20_000);
    expect(reloadAsync).not.toHaveBeenCalled();
    expect(track.mock.calls).toEqual([[expect.objectContaining({ outcome: 'skipped_share' })]]);
  });

  it('waits for the next start while a video is being copied', async () => {
    startLaunchUpdateGate({ development: false });
    await pass(0);
    expect(isOpen()).toBe(false);
    startCopying();
    notifyLaunchUpdateAuthReady();
    await pass(0);
    expect(isOpen()).toBe(true);
    await pass(20_000);
    expect(reloadAsync).not.toHaveBeenCalled();
    // Decided against, and not called off at the last moment.
    expect(track.mock.calls).toEqual([[expect.objectContaining({ outcome: 'skipped_share' })]]);
  });

  it.each([
    ['a video is being copied', startCopying],
    ['a link was shared', () => (phone.address = sharedFromIphone('weburl'))],
  ])('calls the restart off when %s just before it', async (_what, share) => {
    phone.os = 'ios';
    flush.mockImplementationOnce(() => new Promise((resolve) => setTimeout(resolve, 500)));
    startLaunchUpdateGate({ development: false });
    notifyLaunchUpdateAuthReady();
    await pass(300);
    share();
    await pass(20_000);
    expect([reloadAsync.mock.calls.length, isOpen()]).toEqual([0, true]);
    expect(reportHandledError.mock.calls).toEqual([
      [
        expect.objectContaining({ message: 'Another app shared something just before the restart.' }),
        expect.anything(),
      ],
    ]);
  });
});
