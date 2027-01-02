// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { reactNativePermissionHarness } from '../../ble/__tests__/react-native-permissions-test-harness';

vi.mock('react-native', async () => {
  const { appState } = await import('./arrival-runtime-harness');
  const { reactNativePermissionHarness: harness } =
    await import('../../ble/__tests__/react-native-permissions-test-harness');
  return {
    Platform: harness.platform,
    PermissionsAndroid: harness.permissionsAndroid,
    TurboModuleRegistry: { get: () => null },
    AppState: {
      get currentState() {
        return appState.currentState;
      },
      addEventListener: (_event: string, handler: (state: string) => void) => {
        appState.handlers.add(handler);
        return { remove: () => appState.handlers.delete(handler) };
      },
    },
  };
});
vi.mock('react-native-ble-plx', () => ({ State: { PoweredOn: 'PoweredOn', PoweredOff: 'PoweredOff' } }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));
vi.mock('../../ble/ble-manager', async () => {
  const { radio } = await import('./arrival-runtime-harness');
  return { getBleManager: () => radio };
});
vi.mock('../../../../modules/live-activity/src/index', () => ({ boardBleNative: null, sessionPresenceNative: null }));
vi.mock('../../analytics', async () => {
  const { track } = await import('./arrival-runtime-harness');
  return { track, capture: track };
});
vi.mock('../../ble/bluetooth-status-store', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useBluetoothConnectedStatus: () => world.connected };
});
vi.mock('../../ble/recognized-board-devices-store', async (importOriginal) => {
  const { world } = await import('./arrival-runtime-harness');
  return {
    ...(await importOriginal<typeof import('../../ble/recognized-board-devices-store')>()),
    useRecognizedBoardDevices: () => world.recognizedDevices,
  };
});
vi.mock('../../ble/use-my-board-serial-configs', () => {
  const noConfigs = { data: [], isResolving: false };
  return { useMyBoardSerialConfigs: () => noConfigs };
});
vi.mock('../../graphql/hooks', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return {
    useBoardsBySerialNumbers: (serials: string[], _types: unknown, options: unknown) => {
      if (serials.length > 0 && world.lookups.at(-1)?.serials !== serials) {
        world.lookups.push({ serials, options });
      }
      const { boards, failed } = world.lookup;
      return {
        data: serials.length > 0 ? boards : undefined,
        isError: failed,
        fetchStatus: 'idle',
        isLoading: boards === undefined && !failed,
      };
    },
  };
});
vi.mock('../../graphql/use-active-board', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useActiveBoard: () => ({ data: world.activeBoard }) };
});
vi.mock('../../../hooks/use-climber-boards', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useClimberBoards: () => ({ viewerUserId: 'me', boards: world.myBoards }) };
});
vi.mock('../../../hooks/use-board-visibility', () => {
  const isVisible = () => true;
  return { useIsBoardConfigVisible: () => isVisible };
});
vi.mock('../../../providers/auth-provider', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useAuth: () => ({ isAuthenticated: world.isAuthenticated }) };
});
vi.mock('../../../providers/bluetooth-provider', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useOptionalBluetoothContext: () => ({ loading: world.connecting }) };
});
vi.mock('../../../providers/quantum-bluetooth-context', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useOptionalQuantumBluetoothState: () => ({ status: world.quantumStatus }) };
});
vi.mock('../../../providers/queue-provider', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return {
    useQueueSessionId: () => ({ sessionId: world.sessionId, sessionAuthorityReady: world.sessionAuthorityReady }),
  };
});
vi.mock('../../../providers/launch-ready-context', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useLaunchReady: () => world.launchReady };
});
vi.mock('../../../providers/feature-flags-provider', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useFeatureFlagsResolved: () => world.flagsResolved };
});
vi.mock('../../../providers/feature-flag-context', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useFeatureFlag: (key: string) => world.flags[key] };
});
vi.mock('../../schedule-idle-task', () => ({
  scheduleIdleTask: (callback: () => void) => {
    const timer = setTimeout(callback, 50);
    return { cancel: () => clearTimeout(timer) };
  },
}));

import { ArrivalRuntime } from '../ArrivalRuntime';
import { dismissArrival, getArrival, noteExplicitBoardPick, resetArrivalStoreForTests } from '../arrival-store';
import { FIRST_ANSWER_HOLD_MS } from '../use-arrival-scan';
import { SERIAL_SETTLE_MS } from '../use-arrival-lookup';
import { claimBleScan, currentBleScanOwner, noteBleScanStarted, releaseBleScan } from '../../ble/ble-scan-slot';
import {
  BOARD_SCAN_COOLDOWN_MS,
  notePickerScanEnded,
  resetRecentBoardScansForTests,
  reusableAppOpenScan,
} from '../../ble/recent-board-scan';
import { normalizeBoardDeviceId } from '../../ble/recognized-board-devices-store';
import { appState, radio, resetWorld, track, world } from './arrival-runtime-harness';
import { GYM_A, GYM_B, testBoard } from './arrival-test-boards';

const mine = testBoard('mine', GYM_A, { serialNumber: '111' });
const boardAtB = testBoard('b1', GYM_B, { serialNumber: '222' });
const secondAtB = testBoard('b2', GYM_B, { serialNumber: '333' });

let view: ReturnType<typeof render>;

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open() {
  view = render(<ArrivalRuntime />);
  await wait(100);
}

async function change(next: Partial<typeof world>) {
  Object.assign(world, next);
  view.rerender(<ArrivalRuntime />);
  await wait(0);
}

async function goTo(state: 'active' | 'inactive' | 'background') {
  appState.currentState = state;
  act(() => appState.handlers.forEach((handler) => handler(state)));
  await wait(0);
}

function hear(serial: string) {
  const onDevice = radio.startDeviceScan.mock.calls.at(-1)?.[2] as (error: unknown, device: unknown) => void;
  act(() => onDevice(null, { id: `box-${serial}`, name: `Kilter Board#${serial}@3`, rssi: -50, serviceUUIDs: null }));
}

const scans = () => radio.startDeviceScan.mock.calls.length;
const SCAN_MS = 15_000;
const TO_FIRST_ANSWER_MS = FIRST_ANSWER_HOLD_MS + SERIAL_SETTLE_MS;

beforeEach(() => {
  vi.useFakeTimers();
  const { permissionsAndroid, platform } = reactNativePermissionHarness;
  platform.OS = 'android';
  platform.Version = 34;
  permissionsAndroid.check.mockReset().mockResolvedValue(true);
  permissionsAndroid.requestMultiple.mockReset();
  resetWorld({ activeBoard: mine, myBoards: [mine], lookup: { boards: [boardAtB], failed: false } });
  resetArrivalStoreForTests(null);
  resetRecentBoardScansForTests();
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
});

afterEach(() => {
  view.unmount();
  expect(reactNativePermissionHarness.permissionsAndroid.requestMultiple).not.toHaveBeenCalled();
  vi.useRealTimers();
});

describe('on app open', () => {
  it('finds the climber at another gym within 3 seconds, and says so once', async () => {
    await open();
    hear('222');
    expect(getArrival()).toBeNull();
    await wait(TO_FIRST_ANSWER_MS);
    expect(getArrival()).toMatchObject({ outcome: 'switch', board: boardAtB, evidence: 'serial' });
    await wait(SCAN_MS);
    expect(getArrival()).toMatchObject({ outcome: 'switch' });
    expect(track.mock.calls.filter(([name]) => name === 'Gym Arrival Found')).toHaveLength(1);
    expect(scans()).toBe(1);
  });

  it('asks about a burst of boxes once, and never for request cards', async () => {
    world.lookup.boards = [boardAtB, secondAtB];
    await open();
    hear('222');
    await wait(300);
    hear('333');
    await wait(TO_FIRST_ANSWER_MS);
    expect(getArrival()).toMatchObject({ outcome: 'ask' });
    expect(world.lookups.map(({ serials }) => serials)).toEqual([['222', '333']]);
    expect(world.lookups.every(({ options }) => options === undefined)).toBe(true);
  });

  it('stops at once, with no lookup, when it hears the climber’s own board', async () => {
    await open();
    hear('111');
    await wait(0);
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBeNull();
    expect(world.lookups).toEqual([]);
    expect(getArrival()).toBeNull();
  });

  it('names a box this phone has used without signal, and nothing else', async () => {
    world.lookup = { boards: undefined, failed: true };
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(getArrival()).toBeNull();
    await change({
      myBoards: [mine, boardAtB],
      recognizedDevices: [
        { deviceId: normalizeBoardDeviceId('box-222'), boardUuid: 'b1', boardType: 'kilter', savedAt: 1 },
      ],
    });
    expect(getArrival()).toMatchObject({ outcome: 'switch', evidence: 'known_box' });
  });

  it('works it out again when the active board arrives late', async () => {
    world.activeBoard = undefined;
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(getArrival()).toBeNull();
    await change({ activeBoard: mine });
    expect(getArrival()).toMatchObject({ outcome: 'switch' });
  });
});

describe('when it does not scan', () => {
  it.each([
    ['signed out', { isAuthenticated: false }],
    ['before launch is ready', { launchReady: false }],
    ['before flags resolve', { flagsResolved: false }],
    ['with gym-arrival-kill on', { flags: { 'gym-arrival-kill': true } }],
    ['with picker-auto-scan-kill on', { flags: { 'picker-auto-scan-kill': true } }],
    ['in a session', { sessionId: 'session' }],
    ['with a stored session not checked yet, or unreachable offline', { sessionAuthorityReady: false }],
    ['connected', { connected: true }],
    ['connecting', { connecting: true }],
    ['connecting to a Quantum', { quantumStatus: 'connecting' }],
  ] as const)('%s', async (_name, overrides) => {
    Object.assign(world, overrides);
    await open();
    await wait(60_000);
    expect(scans()).toBe(0);
    expect(radio.state).not.toHaveBeenCalled();
  });

  it('without the permission, whatever happens on screen', async () => {
    reactNativePermissionHarness.permissionsAndroid.check.mockResolvedValue(false);
    await open();
    await goTo('inactive');
    await goTo('active');
    await wait(60_000);
    expect(scans()).toBe(0);
    expect(track).not.toHaveBeenCalled();
  });
});

describe('session restore at launch', () => {
  it('waits for it, then scans when there was none', async () => {
    world.sessionAuthorityReady = false;
    await open();
    await wait(5_000);
    expect(scans()).toBe(0);
    await change({ sessionAuthorityReady: true });
    await wait(100);
    expect(scans()).toBe(1);
  });

  it('never scans when the session comes back', async () => {
    world.sessionAuthorityReady = false;
    await open();
    await change({ sessionId: 'restored', sessionAuthorityReady: true });
    await wait(60_000);
    expect(scans()).toBe(0);
  });
});

describe('a kill switch flipped mid-scan', () => {
  it('stops the radio', async () => {
    await open();
    await change({ flags: { 'gym-arrival-kill': true } });
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBeNull();
  });
});

describe('giving way', () => {
  it('ends the scan and takes the finding down when the climber connects', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    await change({ connecting: true });
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(getArrival()).toBeNull();
    await change({ connecting: false, connected: true });
    // Letting the board go again brings nothing back.
    await change({ connected: false });
    await wait(60_000);
    expect(getArrival()).toBeNull();
    expect(scans()).toBe(1);
  });

  it('brings the finding back when the connect fails', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    await change({ connecting: true });
    await change({ connecting: false });
    expect(getArrival()).toMatchObject({ outcome: 'switch' });
    expect(scans()).toBe(1);
  });

  it('hands a connect’s own scan the radio and never stops it', async () => {
    await open();
    hear('222');
    const connect = Symbol('android-connect');
    act(() => noteBleScanStarted(connect));
    await wait(0);
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    await wait(SCAN_MS);
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBe(connect);
  });

  it('leaves a session started mid-scan alone', async () => {
    await open();
    hear('222');
    await change({ sessionId: 'session' });
    await wait(SCAN_MS);
    expect(getArrival()).toBeNull();
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
  });

  it('does not start while the rest timer has the radio', async () => {
    claimBleScan(Symbol('rest-timer'));
    await open();
    await wait(60_000);
    expect(scans()).toBe(0);
  });
});

describe('leaving and coming back', () => {
  it('ends the scan in the background, not for Control Center', async () => {
    await open();
    await goTo('inactive');
    expect(radio.stopDeviceScan).not.toHaveBeenCalled();
    await goTo('background');
    expect(radio.stopDeviceScan).toHaveBeenCalledOnce();
  });

  it('does not start one that the background overtook', async () => {
    let powerOn: (state: string) => void = () => {};
    radio.state.mockReturnValue(new Promise((resolve) => (powerOn = resolve)));
    await open();
    await goTo('background');
    await act(async () => powerOn('PoweredOn'));
    expect(scans()).toBe(0);
  });

  it('scans again on return, once the shared 30 seconds are over', async () => {
    await open();
    await wait(1_000);
    await goTo('background');
    await wait(10_000);
    await goTo('active');
    await wait(BOARD_SCAN_COOLDOWN_MS - 10_000 - 1);
    expect(scans()).toBe(1);
    await wait(100);
    expect(scans()).toBe(2);
  });

  it('waits out the picker’s scan too', async () => {
    notePickerScanEnded(Date.now());
    await open();
    await wait(BOARD_SCAN_COOLDOWN_MS - 200);
    expect(scans()).toBe(0);
    await wait(200);
    expect(scans()).toBe(1);
  });

  it('reads a fresh scan again after a quick hop instead of scanning', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    await goTo('background');
    await wait(5_000);
    await goTo('active');
    await wait(60_000);
    expect(scans()).toBe(1);
    expect(getArrival()).toMatchObject({ outcome: 'switch' });
  });

  it('never brings back what an earlier opening heard', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    await goTo('background');
    await wait(60 * 60_000);
    world.lookup.boards = [];
    await goTo('active');
    expect(getArrival()).toBeNull();
    await wait(100);
    expect(scans()).toBe(2);
    await wait(SCAN_MS);
    expect(getArrival()).toBeNull();
  });

  it('takes the finding down when the next proper scan hears nothing', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    expect(getArrival()).not.toBeNull();
    await wait(100);
    await wait(SCAN_MS);
    expect(scans()).toBe(2);
    expect(getArrival()).toBeNull();
  });
});

describe('what the climber says', () => {
  it('stays quiet after a ✕, also on the next opening', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    act(() => dismissArrival());
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    await wait(100);
    hear('222');
    await wait(SCAN_MS);
    expect(scans()).toBe(2);
    expect(getArrival()).toBeNull();
  });

  it('leaves a board picked before the answer alone', async () => {
    await open();
    hear('222');
    act(() => noteExplicitBoardPick());
    await wait(SCAN_MS);
    expect(getArrival()).toBeNull();
  });
});

describe('for the board picker', () => {
  it('leaves what a full scan heard', async () => {
    await open();
    hear('222');
    await wait(SCAN_MS);
    expect(reusableAppOpenScan(Date.now())?.devices).toHaveLength(1);
  });
});
