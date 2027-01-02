// Opens ArrivalRuntime over the fakes of arrival-runtime-harness.ts, and does to
// it what a climber would. Import this before anything from the app: the mocks
// are set as it loads.

import { afterEach, beforeEach, expect, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
vi.mock('../../../../modules/wifi-join/src/guest', async () => {
  const { wifiNetwork } = await import('./arrival-runtime-harness');
  return {
    currentNetworkAmong: async (ssids: readonly string[]) => {
      wifiNetwork.read(ssids);
      const { name, accessPoint } = wifiNetwork;
      return name !== null && ssids.includes(name) ? { ssid: name, accessPoint } : null;
    },
  };
});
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
  const { boards, world } = await import('./arrival-runtime-harness');
  const readActiveBoard = () => world.activeBoard ?? null;
  return {
    useActiveBoard: () => ({ data: world.activeBoard }),
    useReadActiveBoard: () => readActiveBoard,
    useSetActiveBoard: () => boards.set,
    hasPendingActiveBoardWrites: () => world.hasPendingWrite,
    getActiveBoardWriteGeneration: () => world.writeGeneration,
  };
});
vi.mock('../../board-discovery/use-adopt-found-board', async () => {
  const { boards } = await import('./arrival-runtime-harness');
  return { useAdoptFoundBoard: () => boards.adopt };
});
vi.mock('../../boards/board-angle-store', async () => {
  const { boards } = await import('./arrival-runtime-harness');
  return { resolveBoardAngle: boards.angleOf };
});
vi.mock('../../see-through-screen', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useSegmentsInSight: () => world.segments };
});
vi.mock('../../../settings', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { getSetting: () => world.switchesByItself, useSetting: () => [world.switchesByItself, () => undefined] };
});
vi.mock('../../../hooks/use-screen-reader-enabled', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useScreenReaderEnabled: () => world.screenReader };
});
vi.mock('../../../components/gym-arrival/ArrivalUndoBar', async () => {
  const { boards } = await import('./arrival-runtime-harness');
  return {
    ArrivalUndoBar: ({ onUndo }: { onUndo: () => Promise<boolean> }) => {
      boards.undo = onUndo;
      return null;
    },
  };
});
vi.mock('../../../hooks/use-climber-boards', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useClimberBoards: () => ({ viewerUserId: world.viewerUserId, boards: world.myBoards }) };
});
vi.mock('../../../hooks/use-viewer-user-id', async () => {
  const { world } = await import('./arrival-runtime-harness');
  return { useViewerUserId: () => world.viewerUserId };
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
  return {
    useOptionalBluetoothContext: () => ({ loading: world.connecting, virtualWallHeld: world.virtualWallHeld }),
  };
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
vi.mock('expo-location', async () => (await import('./arrival-runtime-harness')).location);
vi.mock('../../graphql/client', async () => {
  const { server } = await import('./arrival-runtime-harness');
  // graphql-request takes the document first, or one object with everything.
  type Call = { document: string; variables: { input?: unknown; gymUuid?: string } };
  const request = async (first: string | Call, second?: Call['variables']) => {
    const { document, variables } = typeof first === 'string' ? { document: first, variables: second ?? {} } : first;
    if (document.includes('searchBoards(')) {
      return { searchBoards: { ...(await server.searchBoards(variables.input)), totalCount: 0 } };
    }
    if (document.includes('gymBoards(')) {
      return { gymBoards: await server.gymBoards(variables.gymUuid ?? '') };
    }
    if (document.includes('gym(')) {
      return { gym: await server.gym(variables.gymUuid ?? '') };
    }
    throw new Error('not a request the runtime may make');
  };
  return { getHttpClient: () => ({ request }) };
});
vi.mock('../../error-reporting', async () => {
  const { track } = await import('./arrival-runtime-harness');
  return { reportHandledError: track, reportError: track };
});
vi.mock('../../schedule-idle-task', () => ({
  scheduleIdleTask: (callback: () => void) => {
    const timer = setTimeout(callback, 50);
    return { cancel: () => clearTimeout(timer) };
  },
}));

import { ArrivalRuntime } from '../ArrivalRuntime';
import { registerArrivalAsker, type ArrivalAskHost } from '../arrival-actions';
import { getArrival, resetArrivalStoreForTests } from '../arrival-store';
import { resetGymWifiMemoryForTests } from '../gym-wifi-memory';
import { FIRST_ANSWER_HOLD_MS } from '../use-arrival-scan';
import { SERIAL_SETTLE_MS } from '../use-arrival-lookup';
import { currentBleScanOwner, releaseBleScan } from '../../ble/ble-scan-slot';
import { resetRecentBoardScansForTests } from '../../ble/recent-board-scan';
import { appState, boards, location, radio, resetWorld, world } from './arrival-runtime-harness';
import { GYM_A, GYM_B, testBoard } from './arrival-test-boards';

export const mine = testBoard('mine', GYM_A, { serialNumber: '111' });
export const boardAtB = testBoard('b1', GYM_B, { serialNumber: '222' });
export const secondAtB = testBoard('b2', GYM_B, { serialNumber: '333' });

/** That screen is in front, and can open the picker. */
export const showScreen = (host: ArrivalAskHost): (() => void) =>
  registerArrivalAsker(host, (arrival) => boards.ask(host, arrival));

let leaveScreens: (() => void)[] = [];
let view: ReturnType<typeof render>;
export let queryClient: QueryClient;

const runtime = () => (
  <QueryClientProvider client={queryClient}>
    <ArrivalRuntime />
  </QueryClientProvider>
);

export async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export async function open() {
  view = render(runtime());
  await wait(100);
}

export async function change(next: Partial<typeof world>) {
  Object.assign(world, next);
  view.rerender(runtime());
  await wait(0);
}

export async function goTo(state: 'active' | 'inactive' | 'background') {
  appState.currentState = state;
  act(() => appState.handlers.forEach((handler) => handler(state)));
  await wait(0);
}

export function hear(serial: string) {
  const onDevice = radio.startDeviceScan.mock.calls.at(-1)?.[2] as (error: unknown, device: unknown) => void;
  act(() => onDevice(null, { id: `box-${serial}`, name: `Kilter Board#${serial}@3`, rssi: -50, serviceUUIDs: null }));
}

/** A box that says no serial: a MoonBoard, or a make and nothing else. */
export function hearBox(name: string, deviceId = `box-${name}`) {
  const onDevice = radio.startDeviceScan.mock.calls.at(-1)?.[2] as (error: unknown, device: unknown) => void;
  act(() => onDevice(null, { id: deviceId, name, rssi: -50, serviceUUIDs: null }));
}

export const found = () => getArrival('me');
export const scans = () => radio.startDeviceScan.mock.calls.length;
export const SCAN_MS = 15_000;
export const TO_FIRST_ANSWER_MS = FIRST_ANSWER_HOLD_MS + SERIAL_SETTLE_MS;

/** Call once at the top of a test file. */
export function setUpArrivalRuntimeWorld(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    const { permissionsAndroid, platform } = reactNativePermissionHarness;
    platform.OS = 'android';
    platform.Version = 34;
    permissionsAndroid.check.mockReset().mockResolvedValue(true);
    permissionsAndroid.requestMultiple.mockReset();
    resetWorld({ activeBoard: mine, myBoards: [mine], lookup: { boards: [boardAtB], failed: false } });
    resetArrivalStoreForTests(null);
    queryClient = new QueryClient();
    resetGymWifiMemoryForTests(null);
    leaveScreens = [showScreen('home'), showScreen('climbs')];
    resetRecentBoardScansForTests();
    const owner = currentBleScanOwner();
    if (owner) {
      releaseBleScan(owner);
    }
  });

  afterEach(() => {
    view.unmount();
    leaveScreens.forEach((leave) => leave());
    queryClient.clear();
    // In no test here may anything ask, or read where the phone was before.
    expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(location.getLastKnownPositionAsync).not.toHaveBeenCalled();
    expect(reactNativePermissionHarness.permissionsAndroid.requestMultiple).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
}
