// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeardPacket } from '../heard-devices';

type OnPacket = (error: Error | null, device: HeardPacket | null) => void;
const radio = vi.hoisted(() => ({
  permission: 'granted',
  isOn: true,
  reason: 'poweredOff',
  send: (() => {}) as (error: Error | null, device: unknown) => void,
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(),
}));
vi.mock('react-native', async () => (await import('../../../components/video-post/__tests__/fake-native')).reactNative);
vi.mock('../../ble/availability', () => ({ waitForBlePoweredOn: async () => radio.isOn }));
vi.mock('../../ble/ble-manager', () => ({ getBleManager: () => radio }));
vi.mock('../../ble/bluetooth-unavailable', () => ({ readBluetoothUnavailableReason: async () => radio.reason }));
vi.mock('../../ble/scan-options', () => ({ HIGH_POWER_BOARD_SCAN_OPTIONS: {} }));
vi.mock('../../ble/use-ble-permissions', () => ({ requestBleRuntimePermissionStatus: async () => radio.permission }));

import { appGoes, native, resetNative } from '../../../components/video-post/__tests__/fake-native';
import { claimBleScan, currentBleScanOwner, releaseBleScan } from '../../ble/ble-scan-slot';
import { LISTENING_MS, REDRAW_MS, useDeviceListening } from '../use-device-listening';

const tv = (over: Partial<HeardPacket> = {}): HeardPacket => ({
  id: 'tv',
  localName: 'Bar TV',
  rssi: -60,
  serviceUUIDs: null,
  serviceData: null,
  ...over,
});
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
async function listening() {
  const view = renderHook(() => useDeviceListening());
  act(() => view.result.current.listen());
  await pass(0);
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetNative();
  Object.assign(radio, { permission: 'granted', isOn: true, reason: 'poweredOff' });
  radio.startDeviceScan.mockImplementation(async (_services: null, _options: unknown, onPacket: OnPacket) => {
    radio.send = onPacket as typeof radio.send;
  });
});
afterEach(() => {
  cleanup();
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
  vi.useRealTimers();
});

describe('listening for devices', () => {
  it('does nothing until it is asked', async () => {
    const { result } = renderHook(() => useDeviceListening());
    await pass(LISTENING_MS);
    expect(result.current.status).toBe('idle');
    expect(radio.startDeviceScan).not.toHaveBeenCalled();
  });

  it('draws what it heard twice a second, and keeps it when the time is up', async () => {
    const { result } = await listening();
    radio.send(null, tv());
    expect(result.current).toMatchObject({ status: 'listening', heard: [] });
    await pass(REDRAW_MS);
    expect(result.current.heard).toEqual([expect.objectContaining({ identity: 'Bar TV' })]);
    await pass(LISTENING_MS);
    expect(result.current.status).toBe('over');
    expect(result.current.heard).toHaveLength(1);
    expect(radio.stopDeviceScan).toHaveBeenCalledTimes(1);
    expect(currentBleScanOwner()).toBeNull();
  });

  it('starts over with nothing heard, on one scan', async () => {
    const { result } = await listening();
    radio.send(null, tv());
    await pass(REDRAW_MS);
    act(() => result.current.listen());
    await pass(0);
    expect(result.current).toMatchObject({ status: 'listening', heard: [] });
    expect(radio.stopDeviceScan).toHaveBeenCalledTimes(1);
    expect(radio.startDeviceScan).toHaveBeenCalledTimes(2);
  });

  it('shows the last packets when it is stopped', async () => {
    const { result } = await listening();
    radio.send(null, tv());
    act(() => result.current.stop());
    expect(result.current.status).toBe('stopped');
    expect(result.current.heard).toHaveLength(1);
  });

  it('stops when the app goes to the background and when the page goes', async () => {
    const { result, unmount } = await listening();
    appGoes('background');
    expect(result.current.status).toBe('stopped');
    appGoes('active');
    act(() => result.current.listen());
    await pass(0);
    unmount();
    expect(radio.stopDeviceScan).toHaveBeenCalledTimes(2);
    expect(currentBleScanOwner()).toBeNull();
  });

  it('goes on after Android’s permission dialog, which puts the app in the background', async () => {
    const { result } = renderHook(() => useDeviceListening());
    act(() => result.current.listen());
    appGoes('background');
    await pass(0);
    expect(result.current.status).toBe('listening');
    expect(radio.startDeviceScan).not.toHaveBeenCalled();
    appGoes('active');
    await pass(0);
    expect(radio.startDeviceScan).toHaveBeenCalledTimes(1);
    expect(native.appState.size).toBe(1);
  });

  it('never starts when the page went while the phone was asking for Bluetooth', async () => {
    const { result, unmount } = renderHook(() => useDeviceListening());
    act(() => result.current.listen());
    unmount();
    await pass(0);
    expect(radio.startDeviceScan).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBeNull();
  });
});

describe('when the phone can’t listen', () => {
  it.each([
    ['blocked', { permission: 'blocked' }],
    ['denied', { permission: 'denied' }],
    ['off', { isOn: false }],
    // iPhones answer here, not when they are asked for the permission.
    ['blocked', { isOn: false, reason: 'unauthorized' }],
    ['off', { permission: 'unsupported' }],
  ])('is %s for %o', async (status, phone) => {
    Object.assign(radio, phone);
    const { result } = await listening();
    expect(result.current.status).toBe(status);
    expect(radio.startDeviceScan).not.toHaveBeenCalled();
  });

  it('leaves a scan alone that somebody asked for', async () => {
    const connect = Symbol('connect');
    claimBleScan(connect);
    const { result } = await listening();
    expect(result.current.status).toBe('busy');
    expect(radio.stopDeviceScan).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBe(connect);
  });

  it('takes over from a scan that nobody asked for', async () => {
    const onPreempted = vi.fn();
    claimBleScan(Symbol('picker'), { preemptible: true, onPreempted });
    const { result } = await listening();
    expect(onPreempted).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('listening');
  });

  it('says so when Bluetooth goes off halfway, and keeps what it heard', async () => {
    const { result } = await listening();
    radio.send(null, tv());
    radio.isOn = false;
    radio.send(new Error('BluetoothLE is powered off'), null);
    await pass(0);
    expect(result.current.status).toBe('off');
    expect(result.current.heard).toHaveLength(1);
  });
});
