// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { QuickstartScanDevice } from '../../../lib/ble/quickstart-scan-device';
import type { BoardScanStatus } from '../../../lib/ble/use-board-scan';

// The picker opened right after the app did. The scan on app open shares its
// cooldown, and the picker must neither scan for what that one just heard nor
// open on an empty slot because of it.

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../lib/ble/bluetooth-authorization', () => ({
  readBluetoothAuthorization: () => 'allowedAlways',
  hasBluetoothAuthorizationRead: () => true,
}));
vi.mock('../../../lib/ble/use-ble-permissions', () => ({ hasAndroidBleScanPermissions: async () => null }));
vi.mock('../../../lib/ble/bluetooth-status-store', () => ({ useBluetoothConnectedStatus: () => false }));
vi.mock('../../../lib/ble/transport-runtime', () => ({ bluetoothTransport: () => undefined }));
vi.mock('../bluetooth-radio', () => ({ watchBluetoothPoweredOn: () => () => {} }));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: vi.fn() }));

const scan = vi.hoisted(() => ({
  status: 'idle' as BoardScanStatus,
  start: vi.fn(),
  adopt: vi.fn(),
  reset: vi.fn(),
  finish: vi.fn(),
  retryLookup: vi.fn(),
}));
vi.mock('../use-quickstart-scan', () => ({
  useQuickstartScan: () => ({ ...scan, unavailableReason: null, devices: [], rows: [], lookup: 'none' }),
}));

import {
  BOARD_SCAN_COOLDOWN_MS,
  lastBoardScanEndedAt,
  noteAppOpenScanEnded,
  resetRecentBoardScansForTests,
} from '../../../lib/ble/recent-board-scan';
import { getCredentialGeneration, invalidateCredentialSnapshots } from '../../../lib/privacy/privacy-cache';
import { usePickerBoardScan } from '../use-picker-board-scan';

const NOW = 1_800_000_000_000;
const device: QuickstartScanDevice = {
  kind: 'moonboard',
  key: 'moon',
  serial: null,
  boardType: 'moonboard',
  deviceId: 'moon',
  name: 'MoonBoard A',
  rssi: -60,
};
const fullScan = { devices: [device], startedAtMs: NOW - 25_000, endedAtMs: NOW - 10_000 };

async function openPicker() {
  const hook = renderHook(() => usePickerBoardScan({ focused: true, autoStart: true, knownBoards: [] }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  hook.rerender();
  return hook;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  resetRecentBoardScansForTests();
  scan.status = 'idle';
  scan.start.mockReset().mockImplementation(async () => {
    scan.status = 'scanning';
  });
  scan.adopt.mockReset().mockImplementation(() => {
    scan.status = 'done';
  });
});

afterEach(() => vi.useRealTimers());

describe('the picker after a scan on app open', () => {
  it('shows what that scan heard, and a tap still scans', async () => {
    noteAppOpenScanEnded(fullScan, getCredentialGeneration());
    const { result } = await openPicker();
    expect(scan.adopt).toHaveBeenCalledExactlyOnceWith(fullScan);
    expect(scan.start).not.toHaveBeenCalled();
    expect(result.current.phase).toBe('done');
    expect(result.current.listenedLongEnough()).toBe(true);

    act(() => result.current.start());
    expect(scan.start).toHaveBeenCalledExactlyOnceWith('picker_tap');
  });

  it.each([
    ['heard nothing', { ...fullScan, devices: [] }],
    ['was cut short', { ...fullScan, startedAtMs: fullScan.endedAtMs - 1_000 }],
    ['is 30 seconds old', { ...fullScan, endedAtMs: NOW - BOARD_SCAN_COOLDOWN_MS }],
  ])('scans by itself when that scan %s', async (_name, appOpenScan) => {
    noteAppOpenScanEnded(appOpenScan, getCredentialGeneration());
    const { result } = await openPicker();
    expect(scan.adopt).not.toHaveBeenCalled();
    expect(scan.start).toHaveBeenCalledExactlyOnceWith('picker_auto');
    expect(result.current.phase).toBe('scanning');
  });

  it('scans by itself when another account was signed in for that scan', async () => {
    noteAppOpenScanEnded(fullScan, getCredentialGeneration());
    invalidateCredentialSnapshots();
    await openPicker();
    expect(scan.adopt).not.toHaveBeenCalled();
    expect(scan.start).toHaveBeenCalledExactlyOnceWith('picker_auto');
  });

  it('starts the cooldown the next app-open scan waits out', async () => {
    const { unmount } = await openPicker();
    expect(lastBoardScanEndedAt()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    unmount();
    expect(lastBoardScanEndedAt()).toBe(NOW + 4_000);
  });
});
