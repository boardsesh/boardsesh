import { expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

// A stateful fake for the BLE controller so we can assert the provider's
// connect/disconnect reconciliation and drive an unsolicited-drop callback,
// without pulling in react-native-ble-plx. `vi.hoisted` so the mock factory
// (hoisted above top-level consts) can see it.
const controllerMock = vi.hoisted(() => {
  const state = { connected: false, disconnectCb: undefined as undefined | (() => void) };
  return {
    state,
    connectByName: vi.fn(async (name: string) => {
      state.connected = true;
      return { deviceId: 'timer-1', deviceName: name };
    }),
    disconnect: vi.fn(async () => {
      state.connected = false;
    }),
    pressButton: vi.fn(async (_code: number) => {}),
    onDisconnect: vi.fn((cb: () => void) => {
      state.disconnectCb = cb;
      return () => {
        state.disconnectCb = undefined;
      };
    }),
    isConnected: vi.fn(() => state.connected),
  };
});

vi.mock('../../lib/ble/rogue-timer-ble', () => ({
  RogueTimerController: class {
    connectByName = controllerMock.connectByName;
    disconnect = controllerMock.disconnect;
    pressButton = controllerMock.pressButton;
    onDisconnect = controllerMock.onDisconnect;
    isConnected = controllerMock.isConnected;
  },
}));

// The active board, the board-LED link (the driver rule's gym-timer gate), the
// rest timer's pacing and the clock the provider reconciles against.
const scenario = vi.hoisted(() => ({
  timerName: null as string | null,
  boardConnected: false,
  confirmedWallDeviceHold: false,
  temporaryName: null as string | null,
  selectionCurrent: true,
  targetSeconds: 60 as number | null,
  mode: 'afterTick' as 'afterTick' | 'onTheMinute',
  nowMs: Date.parse('2026-10-24T10:00:00.000Z'),
}));
vi.mock('../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({
    data: scenario.timerName ? { timerName: scenario.timerName } : null,
    isBoardSelectionCurrent: () => scenario.selectionCurrent,
  }),
}));
vi.mock('../../hooks/use-session-timer-driver', () => ({
  useSessionTimerDriver: (confirmedWallDeviceHold = false) => ({
    canDriveGymTimer: scenario.boardConnected || confirmedWallDeviceHold,
  }),
}));
vi.mock('../../hooks/use-confirmed-wall-device-hold', () => ({
  useConfirmedWallDeviceHold: () =>
    scenario.confirmedWallDeviceHold ? { timerName: scenario.temporaryName ?? scenario.timerName } : null,
}));
vi.mock('../../hooks/use-effective-rest-pacing', () => ({
  useEffectiveRestPacing: () => ({ targetSeconds: scenario.targetSeconds, mode: scenario.mode }),
}));
vi.mock('../queue-provider', () => ({ useQueueSessionId: () => ({ sessionId: null }) }));
vi.mock('../../lib/clock', () => ({ nowMs: () => scenario.nowMs }));

import { RogueTimerCommand } from '@boardsesh/ble-protocol/rogue-timer';
import { RogueTimerProvider } from '../rogue-timer-provider';
import { useRogueTimer } from '../rogue-timer-context';
import { noteRestTimerTick, resetRestTimerStoreForTests } from '../../lib/rest-timer-store';
import { noteSessionTimerTick } from '../../lib/session-timer/tick-events';

const wrapper = ({ children }: { children: ReactNode }) => <RogueTimerProvider>{children}</RogueTimerProvider>;

const T0 = scenario.nowMs;
const RESTART = [RogueTimerCommand.STOPWATCH, RogueTimerCommand.RESET, RogueTimerCommand.OK];
const nowIso = () => new Date(scenario.nowMs).toISOString();

/** A climb saved on this phone, in the tick saver's order: the session timer hears first, then the rest timer. */
function logClimb(climbedAt = nowIso()) {
  noteSessionTimerTick(climbedAt, scenario.nowMs);
  noteRestTimerTick(climbedAt, 'afterTick', scenario.nowMs);
}

function pressed(): number[] {
  return controllerMock.pressButton.mock.calls.map((call) => call[0]);
}

/** Move the provider's clock and its timers together. */
async function advance(ms: number) {
  scenario.nowMs += ms;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Mount with a paired timer and the board LED held, wait for the link, then take over the timers. */
async function renderConnected() {
  scenario.timerName = 'Rogue Echo Gym Timer';
  scenario.boardConnected = true;
  const rendered = renderHook(() => useRogueTimer(), { wrapper });
  await waitFor(() => expect(rendered.result.current.status).toBe('connected'));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  return rendered;
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function resetScenario() {
  controllerMock.state.connected = false;
  controllerMock.state.disconnectCb = undefined;
  controllerMock.connectByName.mockClear();
  controllerMock.disconnect.mockClear();
  controllerMock.pressButton.mockClear();
  controllerMock.onDisconnect.mockClear();
  scenario.timerName = null;
  scenario.boardConnected = false;
  scenario.confirmedWallDeviceHold = false;
  scenario.temporaryName = null;
  scenario.selectionCurrent = true;
  scenario.targetSeconds = 60;
  scenario.mode = 'afterTick';
  scenario.nowMs = T0;
  resetRestTimerStoreForTests();
}

beforeEach(resetScenario);
afterEach(() => {
  vi.useRealTimers();
});

export { controllerMock, scenario, wrapper, RESTART, nowIso, logClimb, pressed, advance, renderConnected, deferred };
