// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import type { CompWallSnapshot } from '../../play-drawer/wall-control-comp';

// Letting go of a link the comp holds (slice 7 of #8916). Being wrong here cuts
// a climber off mid-session, so the release only acts on a settled answer from
// a fresh snapshot about the board the link belongs to, once per link, and it
// never connects anything itself.

const COMP = 'comp-winter';
const GYM = 'gym-sandbox';
const BOARD_A = 'board-a';
const BOARD_B = 'board-b';

type Watch = { snapshot: CompWallSnapshot | null; settled: boolean; fresh: boolean };

const ctrl = vi.hoisted(() => ({
  activeBoard: 'board-b',
  watch: {} as Record<string, Watch>,
  offline: false,
  roles: { hasData: true, settled: true, comps: [] as Array<{ uuid: string; viewerRole: string | null }> },
  lightingCompUuid: null as string | null,
  bluetooth: null as ReturnType<typeof makeBluetooth> | null,
  quantumStatus: 'inactive',
  quantum: { connect: vi.fn(), disconnect: vi.fn() },
}));
const sheet = vi.hoisted(() => vi.fn());
// What the stream and the reads report changes outside React; this re-renders
// the hooks that read it, as their own state would.
const inputs = vi.hoisted(() => ({ version: 0, listeners: new Set<() => void>() }));

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 } }));
vi.mock('../../../lib/comps/comp-sheet-store', () => ({ requestCompSheet: sheet }));
vi.mock('../../../lib/comps/use-gym-comps-enabled', () => ({ useGymCompsEnabled: () => true }));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: { uuid: ctrl.activeBoard } }),
}));
vi.mock('../../../providers/bluetooth-provider', () => ({ useOptionalBluetoothContext: () => ctrl.bluetooth }));
vi.mock('../../../providers/quantum-bluetooth-context', () => ({
  useOptionalQuantumBluetoothState: () => ({ status: ctrl.quantumStatus }),
  useOptionalQuantumBluetoothActions: () => ctrl.quantum,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => ctrl.offline }));
vi.mock('../../../lib/comps/use-board-comp-watch', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    inputs.listeners.add(listener);
    return () => inputs.listeners.delete(listener);
  };
  return {
    useBoardCompWatch: (boardUuid: string | null) => {
      useSyncExternalStore(subscribe, () => inputs.version);
      return (boardUuid && ctrl.watch[boardUuid]) ?? { snapshot: null, settled: true, fresh: false };
    },
  };
});
vi.mock('../../../lib/comps/use-gym-comps', () => ({ useGymComps: () => ctrl.roles }));
vi.mock('../../../lib/comps/comp-lighting-device', () => ({ useLightingCompUuid: () => ctrl.lightingCompUuid }));

import { holdBoardForComp, resetCompBoardHoldStore } from '../../../lib/comps/comp-board-hold';
import { CompBoardHoldRuntime } from '../CompBoardHoldRuntime';

function makeBluetooth(over: { isConnected?: boolean; virtualWallHeld?: boolean } = {}) {
  return {
    isConnected: false,
    virtualWallHeld: false,
    connect: vi.fn(),
    connectAfterBoardSwitch: vi.fn(),
    takeVirtualWall: vi.fn(),
    reassertWall: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined),
    releaseVirtualWall: vi.fn(),
    ...over,
  };
}

/** A live category on `boardUuid`; a new object each call, like each stream message. */
function live(boardUuid: string, over: Partial<Watch> = {}): Watch {
  const snapshot: CompWallSnapshot = {
    phase: 'live',
    comp: { uuid: COMP, gymUuid: GYM, boardUuid, categories: [{ status: 'live' }] },
  };
  return { snapshot, settled: true, fresh: true, ...over };
}

let view: ReturnType<typeof render>;
function mount() {
  view = render(createElement(CompBoardHoldRuntime));
}
function rerender(change: () => void) {
  act(() => {
    change();
    inputs.version += 1;
    for (const listener of inputs.listeners) {
      listener();
    }
  });
  view.rerender(createElement(CompBoardHoldRuntime));
}
const link = () => ctrl.bluetooth as ReturnType<typeof makeBluetooth>;

/** Nothing the runtime does may ever reach for the board. */
function expectNoAttemptFromTheApp() {
  expect(link().connect).not.toHaveBeenCalled();
  expect(link().connectAfterBoardSwitch).not.toHaveBeenCalled();
  expect(link().takeVirtualWall).not.toHaveBeenCalled();
  expect(link().reassertWall).not.toHaveBeenCalled();
  expect(ctrl.quantum.connect).not.toHaveBeenCalled();
}

beforeEach(() => {
  resetCompBoardHoldStore();
  sheet.mockClear();
  ctrl.activeBoard = BOARD_B;
  ctrl.watch = { [BOARD_B]: live(BOARD_B) };
  ctrl.offline = false;
  ctrl.roles = { hasData: true, settled: true, comps: [{ uuid: COMP, viewerRole: null }] };
  ctrl.lightingCompUuid = null;
  ctrl.bluetooth = makeBluetooth({ isConnected: true });
  ctrl.quantumStatus = 'inactive';
  ctrl.quantum = { connect: vi.fn(), disconnect: vi.fn().mockResolvedValue(undefined) };
});

afterEach(cleanup);

describe('no ping-pong: one disconnect per attempt, no attempt from the app', () => {
  it('lets go of a reconnect once, and of the next one once', () => {
    mount();
    expect(link().disconnect).toHaveBeenCalledTimes(1);
    // The provider drops the link; renders go by while the category runs.
    rerender(() => (link().isConnected = false));
    rerender(() => (ctrl.watch[BOARD_B] = live(BOARD_B)));
    expect(link().disconnect).toHaveBeenCalledTimes(1);
    // A reconnect (the lock-screen bulb, CoreBluetooth restoring it) brings it back.
    rerender(() => (link().isConnected = true));
    expect(link().disconnect).toHaveBeenCalledTimes(2);
    expect(sheet).toHaveBeenCalledTimes(2);
    expectNoAttemptFromTheApp();
  });

  it('disconnects once while the disconnect is still on its way, however the stream ticks', () => {
    mount();
    for (let tick = 0; tick < 5; tick += 1) {
      rerender(() => (ctrl.watch[BOARD_B] = live(BOARD_B)));
    }
    expect(link().disconnect).toHaveBeenCalledTimes(1);
    expect(sheet).toHaveBeenCalledTimes(1);
    expectNoAttemptFromTheApp();
  });

  it('lets go of Quantum the same way and never connects it', () => {
    ctrl.bluetooth = makeBluetooth();
    ctrl.quantumStatus = 'connected';
    mount();
    expect(ctrl.quantum.disconnect).toHaveBeenCalledTimes(1);
    rerender(() => (ctrl.quantumStatus = 'disconnected'));
    rerender(() => (ctrl.quantumStatus = 'connected'));
    expect(ctrl.quantum.disconnect).toHaveBeenCalledTimes(2);
    expectNoAttemptFromTheApp();
  });
});

describe('never on an answer it cannot trust', () => {
  it('leaves the link alone while the answer is still settling, though new connects are held', () => {
    ctrl.watch[BOARD_B] = live(BOARD_B, { settled: false });
    mount();
    expect(link().disconnect).not.toHaveBeenCalled();
    expect(holdBoardForComp()).toBe(true);
  });

  it('leaves the link alone offline', () => {
    ctrl.offline = true;
    mount();
    expect(link().disconnect).not.toHaveBeenCalled();
  });

  it.each([
    ['failed', { hasData: false, settled: true, comps: [] }],
    ['still loading', { hasData: false, settled: false, comps: [] }],
  ])('leaves the link alone while the role read has %s', (_state, roles) => {
    ctrl.roles = roles;
    mount();
    expect(link().disconnect).not.toHaveBeenCalled();
    expect(sheet).not.toHaveBeenCalled();
  });

  it('waits for a snapshot from after the stream reopened', () => {
    ctrl.watch[BOARD_B] = live(BOARD_B, { fresh: false });
    mount();
    expect(link().disconnect).not.toHaveBeenCalled();
    rerender(() => (ctrl.watch[BOARD_B] = live(BOARD_B)));
    expect(link().disconnect).toHaveBeenCalledTimes(1);
  });

  it('leaves a link on another board alone, then holds the comp board once linked there', () => {
    ctrl.activeBoard = BOARD_A;
    ctrl.watch = { [BOARD_B]: live(BOARD_B) };
    mount();
    // Switching boards: until the provider tears it down, the link is still board A's.
    rerender(() => (ctrl.activeBoard = BOARD_B));
    expect(link().disconnect).not.toHaveBeenCalled();
    rerender(() => (link().isConnected = false));
    rerender(() => (link().isConnected = true));
    expect(link().disconnect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a judge', () => (ctrl.roles.comps = [{ uuid: COMP, viewerRole: 'judge' }])],
    ["the comp's lighting device", () => (ctrl.lightingCompUuid = COMP)],
  ])('never lets go for %s', (_who, arrange) => {
    arrange();
    mount();
    expect(link().disconnect).not.toHaveBeenCalled();
  });

  it('releases a wall with no lights only on a trusted answer too', () => {
    ctrl.bluetooth = makeBluetooth({ virtualWallHeld: true });
    ctrl.watch[BOARD_B] = live(BOARD_B, { fresh: false });
    mount();
    expect(link().releaseVirtualWall).not.toHaveBeenCalled();
    rerender(() => (ctrl.watch[BOARD_B] = live(BOARD_B)));
    expect(link().releaseVirtualWall).toHaveBeenCalledTimes(1);
  });
});
