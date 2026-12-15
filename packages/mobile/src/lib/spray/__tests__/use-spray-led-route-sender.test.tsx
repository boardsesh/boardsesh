// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_STATE_MAP } from '@boardsesh/board-constants/hold-states';

const mocks = vi.hoisted(() => ({
  uuid: vi.fn(),
  payload: vi.fn(),
  settings: vi.fn(),
  layout: vi.fn(),
  mapping: vi.fn(),
  show: vi.fn(),
  clear: vi.fn(),
  close: vi.fn(),
  detach: vi.fn(),
  setLighting: vi.fn(),
  create: vi.fn(),
  loadDriver: vi.fn(),
  invalidate: vi.fn(),
  failure: vi.fn(),
  credential: 0,
  privacy: 'current',
  removal: 0,
  registered: null as null | { wallUuid: string },
  ownsLane: true,
  background: null as ((state: string) => void) | null,
  credentialChanged: null as (() => void) | null,
  configuration: null as ((wallUuid: string) => void) | null,
  withdrawal: null as ((layoutId?: number) => void) | null,
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.background = listener;
      return { remove: vi.fn() };
    },
  },
}));
vi.mock('../spray-led-driver', () => ({ loadSprayLedDriver: mocks.loadDriver }));
vi.mock('../spray-led-ble-primer', () => ({ explainSprayBluetooth: async () => true }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => 'query-client' }));
vi.mock('@boardsesh/spray-wall-geometry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/spray-wall-geometry')>()),
  buildSprayLedMapping: mocks.mapping,
}));
vi.mock('@boardsesh/led-controller', () => ({
  createLedPreviewSession: mocks.create,
  getLedControllerDriver: () => 'wled-driver',
}));
vi.mock('../../privacy/privacy-cache', () => ({
  getCredentialGeneration: () => mocks.credential,
  subscribeToCredentialChanges: (listener: () => void) => {
    mocks.credentialChanged = listener;
    return vi.fn();
  },
}));
vi.mock('../../hold-color-overrides', () => ({
  hexToRgb: (color: string) => {
    const hex = color.replace('#', '');
    return /^[\da-f]{6}$/i.test(hex)
      ? {
          red: parseInt(hex.slice(0, 2), 16),
          green: parseInt(hex.slice(2, 4), 16),
          blue: parseInt(hex.slice(4, 6), 16),
        }
      : null;
  },
}));
vi.mock('../spray-led-config-events', () => ({
  subscribeSprayLedConfiguration: (listener: (wallUuid: string) => void) => {
    mocks.configuration = listener;
    return vi.fn();
  },
}));
vi.mock('../spray-wall-registry', () => ({
  getSprayWall: () => mocks.registered,
  sprayWallRemovalGeneration: () => mocks.removal,
  subscribeToSprayWallWithdrawals: (listener: (layoutId?: number) => void) => {
    mocks.withdrawal = listener;
    return vi.fn();
  },
}));
vi.mock('../spray-privacy-generation', () => ({ sprayPrivacyGeneration: () => mocks.privacy }));
vi.mock('../spray-wall-loader', () => ({ fetchSprayWallUuid: mocks.uuid }));
vi.mock('../spray-led-route-geometry', () => ({ loadSprayLedRouteGeometry: mocks.payload }));
vi.mock('../use-spray-wall-led-settings', () => ({ loadSprayWallLedSettings: mocks.settings }));
vi.mock('../spray-wall-tnut-store', () => ({ loadSprayWallTnutLayout: mocks.layout }));

import { useSprayLedRouteSender } from '../use-spray-led-route-sender';
import { sprayLedPhotoKey } from '../spray-led-photo-key';

const homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const payload = {
  frame: { width: 1000, height: 800 },
  wall: { layoutId: 42, currentVersion: { id: 3 } },
  boardWidth: 1000,
  boardHeight: 800,
  homography,
  holds: [{ id: 7, cx: 500, cy: 400, r: 60 }],
  photo: { url: 'https://private/photo', width: 1200, height: 900, expiresAt: 'later' },
};
const layout = {
  photoKey: sprayLedPhotoKey({ frame: { width: 1000, height: 800 }, homography }),
  wiring: { initialSkip: 2 },
};
const useSender = (boardName = 'spray', layoutId = 42) =>
  useSprayLedRouteSender({ boardName, layoutId, onInvalidated: mocks.invalidate, onFailure: mocks.failure });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.credential = 0;
  mocks.privacy = 'current';
  mocks.removal = 0;
  mocks.loadDriver.mockResolvedValue('wled-driver');
  mocks.registered = null;
  mocks.uuid.mockResolvedValue('spray-wall');
  mocks.settings.mockResolvedValue({ enabled: true, controller: { type: 'wled', url: 'http://wall.local' } });
  mocks.payload.mockResolvedValue(payload);
  mocks.layout.mockResolvedValue(layout);
  mocks.mapping.mockReturnValue({
    holes: [],
    holds: [{ holdId: 7, holeIndices: [0], ledIds: ['a', 'b'], indices: [2, 5] }],
  });
  mocks.show.mockResolvedValue(true);
  mocks.clear.mockResolvedValue(true);
  mocks.close.mockResolvedValue(undefined);
  mocks.detach.mockResolvedValue(undefined);
  mocks.ownsLane = true;
  mocks.create.mockReturnValue({
    show: mocks.show,
    clear: mocks.clear,
    close: mocks.close,
    detach: mocks.detach,
    isOwner: () => mocks.ownsLane,
    setLighting: mocks.setLighting,
  });
});
afterEach(cleanup);

describe('spray route transport', () => {
  const useUpperSender = (lightAboveHolds = true) =>
    useSprayLedRouteSender({
      boardName: 'spray',
      layoutId: 42,
      colorOverrides: { STARTING: '#804020' },
      lightAboveHolds,
      onInvalidated: mocks.invalidate,
      onFailure: mocks.failure,
    });

  function upperMapping() {
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [{ holdId: 7, holeIndices: [0], ledIds: ['a'], indices: [2], aboveLedIds: ['b'], aboveIndices: [5] }],
    });
  }

  it.each(['below', 'alternating'])(
    'lights the separate upper LED at 25% white for %s placement',
    async (ledPlacement) => {
      mocks.layout.mockResolvedValue({ ...layout, ledPlacement });
      upperMapping();
      const { result } = renderHook(() => useUpperSender());
      expect(await result.current.send('p7r1')).toBe(true);
      expect(mocks.show).toHaveBeenCalledWith(
        [2, 5],
        [
          { index: 2, color: [128, 64, 32] },
          { index: 5, color: [64, 64, 64] },
        ],
      );
    },
  );

  it.each(['center', 'sides'])('keeps upper lighting disabled for %s placement', async (ledPlacement) => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement });
    upperMapping();
    const { result } = renderHook(() => useUpperSender());
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.show).toHaveBeenCalledWith([2], [{ index: 2, color: [128, 64, 32] }]);
  });

  it('lights every manually assigned upper LED in white without changing the primary override', async () => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [
        {
          holdId: 7,
          holeIndices: [0],
          ledIds: ['a'],
          indices: [2],
          aboveLedIds: ['b', 'c'],
          aboveIndices: [5, 9],
        },
      ],
    });
    const { result } = renderHook(() => useUpperSender());
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.show).toHaveBeenCalledWith(
      [2, 5, 9],
      [
        { index: 2, color: [128, 64, 32] },
        { index: 5, color: [64, 64, 64] },
        { index: 9, color: [64, 64, 64] },
      ],
    );
  });

  it('leaves upper references dark when the option is off', async () => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    upperMapping();
    const { result } = renderHook(() => useUpperSender(false));
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.show).toHaveBeenCalledWith([2], [{ index: 2, color: [128, 64, 32] }]);
  });

  it('lights primary LEDs when the optional upper position is missing or unwired', async () => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [{ holdId: 7, holeIndices: [0], ledIds: ['a'], indices: [2], aboveLedIds: ['unwired'], aboveIndices: [] }],
    });
    const { result } = renderHook(() => useUpperSender());
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.show).toHaveBeenCalledWith([2], [{ index: 2, color: [128, 64, 32] }]);
  });

  it('keeps route LEDs at full brightness when another hold also refers to them as upper LEDs', async () => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'alternating' });
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [
        { holdId: 7, holeIndices: [0], ledIds: ['a'], indices: [2], aboveLedIds: ['b'], aboveIndices: [5] },
        { holdId: 8, holeIndices: [1], ledIds: ['b'], indices: [5], aboveLedIds: ['a'], aboveIndices: [2] },
      ],
    });
    const { result } = renderHook(() => useUpperSender());
    expect(await result.current.send('p7r1p8r1')).toBe(true);
    expect(mocks.show).toHaveBeenCalledWith(
      [2, 5],
      [
        { index: 2, color: [128, 64, 32] },
        { index: 5, color: [128, 64, 32] },
      ],
    );
  });

  it('refreshes the owned route after the upper-light setting changes without reasserting the queue', async () => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    upperMapping();
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    expect(await result.current.send('p7r1')).toBe(true);
    mocks.invalidate.mockClear();
    rerender({ enabled: true });
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(2));
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalledWith(true);
    expect(mocks.show.mock.lastCall?.[0]).toEqual([2, 5]);
  });

  it('does not take a wall or send a command when the option changes without a route session', () => {
    const { rerender } = renderHook(({ enabled }) => useUpperSender(enabled), { initialProps: { enabled: false } });
    rerender({ enabled: true });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalledWith(true);
  });

  it('uses the new setting in a pending first route and preserves its acknowledgement', async () => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    upperMapping();
    let complete!: (geometry: typeof payload) => void;
    mocks.payload.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    const pending = result.current.send('p7r1');
    await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalled());
    rerender({ enabled: true });
    complete(payload);
    expect(await pending).toBe(true);
    expect(mocks.show.mock.lastCall?.[0]).toEqual([2, 5]);
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it('uses a changed option while the first route is still loading controller settings', async () => {
    upperMapping();
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    let complete!: (settings: { enabled: boolean; controller: { type: string; url: string } }) => void;
    mocks.settings.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    const pending = result.current.send('p7r1');
    await vi.waitFor(() => expect(mocks.settings).toHaveBeenCalled());
    expect(mocks.create).not.toHaveBeenCalled();
    rerender({ enabled: true });
    complete({ enabled: true, controller: { type: 'wled', url: 'http://wall.local' } });
    expect(await pending).toBe(true);
    expect(mocks.show.mock.lastCall?.[0]).toEqual([2, 5]);
  });

  it('applies a deferred upper-light change to the acknowledged route when its replacement fails', async () => {
    upperMapping();
    mocks.settings.mockResolvedValue({
      enabled: true,
      controller: { type: 'wled', url: 'http://wall.local' },
      brightness: 200,
      autoOffMinutes: 30,
    });
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    expect(await result.current.send('p7r1')).toBe(true);
    let complete!: (geometry: typeof payload) => void;
    mocks.payload.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const replacement = result.current.send('p8r1');
    await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(2));
    mocks.settings.mockResolvedValue({
      enabled: true,
      controller: { type: 'wled', url: 'http://wall.local' },
      brightness: 90,
      autoOffMinutes: 0,
    });
    rerender({ enabled: true });
    complete(payload);
    expect(await replacement).toBe(false);
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(2));
    expect(mocks.show.mock.lastCall).toEqual([
      [2, 5],
      [
        { index: 2, color: [128, 64, 32] },
        { index: 5, color: [64, 64, 64] },
      ],
    ]);
    expect(mocks.invalidate).not.toHaveBeenCalledWith(true);
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.setLighting).toHaveBeenCalledExactlyOnceWith({ brightness: 90, autoOffMinutes: 0 });
  });

  it.each(['preview', 'release', 'abort', 'credentials', 'returned-option', 'background'])(
    'does not replay a deferred option after %s',
    async (change) => {
      upperMapping();
      mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
      const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
        initialProps: { enabled: false },
      });
      expect(await result.current.send('p7r1')).toBe(true);
      let complete!: (geometry: typeof payload) => void;
      mocks.payload.mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      );
      const controller = new AbortController();
      const replacement = result.current.send('p8r1', false, controller.signal);
      await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(2));
      rerender({ enabled: true });
      act(() => {
        if (change === 'preview') {
          mocks.ownsLane = false;
        }
        if (change === 'release') {
          result.current.release();
        }
        if (change === 'abort') {
          controller.abort();
        }
        if (change === 'credentials') {
          mocks.credential++;
          mocks.credentialChanged?.();
        }
        if (change === 'background') {
          mocks.background?.('background');
        }
      });
      if (change === 'returned-option') {
        rerender({ enabled: false });
      }
      complete(payload);
      expect(await replacement).toBe(false);
      await act(async () => undefined);
      expect(mocks.show).toHaveBeenCalledTimes(1);
      expect(mocks.payload).toHaveBeenCalledTimes(2);
      if (change === 'background') {
        act(() => mocks.background?.('active'));
        expect(mocks.invalidate).toHaveBeenCalledWith(true);
      }
    },
  );

  it.each([false, true])(
    'waits for a newer pending route before repairing the option (accepted=%s)',
    async (accepted) => {
      mocks.mapping.mockReturnValue({
        holes: [],
        holds: [
          { holdId: 7, holeIndices: [0], ledIds: ['a'], indices: [2], aboveLedIds: ['b'], aboveIndices: [5] },
          { holdId: 8, holeIndices: [1], ledIds: ['c'], indices: [3], aboveLedIds: ['d'], aboveIndices: [6] },
        ],
      });
      mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
      const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
        initialProps: { enabled: false },
      });
      expect(await result.current.send('p7r1')).toBe(true);
      let finishReplacement!: (geometry: typeof payload) => void;
      let finishNewest!: (geometry: typeof payload) => void;
      mocks.payload.mockReturnValueOnce(
        new Promise((resolve) => {
          finishReplacement = resolve;
        }),
      );
      const replacement = result.current.send('p9r1');
      await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(2));
      rerender({ enabled: true });
      mocks.payload.mockReturnValueOnce(
        new Promise((resolve) => {
          finishNewest = resolve;
        }),
      );
      const newest = result.current.send(accepted ? 'p8r1' : 'p10r1');
      await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(3));
      finishReplacement(payload);
      expect(await replacement).toBe(false);
      expect(mocks.show).toHaveBeenCalledTimes(1);
      expect(mocks.payload).toHaveBeenCalledTimes(3);
      finishNewest(payload);
      expect(await newest).toBe(accepted);
      await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(2));
      expect(mocks.show.mock.lastCall?.[0]).toEqual(accepted ? [3, 6] : [2, 5]);
      expect(mocks.payload).toHaveBeenCalledTimes(accepted ? 3 : 4);
    },
  );

  it('does not retry a failed deferred refresh indefinitely', async () => {
    upperMapping();
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    expect(await result.current.send('p7r1')).toBe(true);
    let complete!: (geometry: typeof payload) => void;
    mocks.payload.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const replacement = result.current.send('p8r1');
    await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(2));
    rerender({ enabled: true });
    mocks.payload.mockResolvedValueOnce(null);
    complete(payload);
    expect(await replacement).toBe(false);
    await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(3));
    await act(async () => undefined);
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(mocks.payload).toHaveBeenCalledTimes(3);
    expect(mocks.failure).toHaveBeenCalledTimes(1);
  });

  it('finishes a changed option during an in-flight controller write before acknowledging the route', async () => {
    upperMapping();
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    let complete!: (acknowledged: boolean) => void;
    mocks.show.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    const pending = result.current.send('p7r1');
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(1));
    rerender({ enabled: true });
    complete(true);
    expect(await pending).toBe(true);
    expect(mocks.show).toHaveBeenCalledTimes(2);
    expect(mocks.show.mock.lastCall?.[0]).toEqual([2, 5]);
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it('preserves an explicitly cleared wall when the option changes', async () => {
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    expect(await result.current.send('p7r1')).toBe(true);
    expect(await result.current.send('')).toBe(true);
    rerender({ enabled: true });
    await Promise.resolve();
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    expect(mocks.invalidate).not.toHaveBeenCalledWith(true);
  });

  it('does not take back a setup preview between acknowledgement and an option-refresh write', async () => {
    upperMapping();
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    let complete!: (acknowledged: boolean) => void;
    mocks.show.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    const pending = result.current.send('p7r1');
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(1));
    rerender({ enabled: true });
    mocks.ownsLane = false;
    complete(true);
    expect(await pending).toBe(false);
    expect(mocks.show).toHaveBeenCalledTimes(1);
  });

  it('does not take the controller back from a setup preview on an option change', async () => {
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    expect(await result.current.send('p7r1')).toBe(true);
    mocks.ownsLane = false;
    rerender({ enabled: true });
    await Promise.resolve();
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it('refreshes the actual preview frames rather than replacing them with another route', async () => {
    mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [{ holdId: 8, holeIndices: [0], ledIds: ['c'], indices: [3], aboveLedIds: ['d'], aboveIndices: [6] }],
    });
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    expect(await result.current.send('p8r1')).toBe(true);
    rerender({ enabled: true });
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(2));
    expect(mocks.show.mock.lastCall?.[0]).toEqual([3, 6]);
    expect(mocks.invalidate).not.toHaveBeenCalledWith(true);
  });

  it('does not steal the lane when a setup preview starts while refreshed geometry is loading', async () => {
    const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
      initialProps: { enabled: false },
    });
    expect(await result.current.send('p7r1')).toBe(true);
    let complete!: (geometry: typeof payload) => void;
    mocks.payload.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    rerender({ enabled: true });
    await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(2));
    mocks.ownsLane = false;
    complete(payload);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.show).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'refreshes the last acknowledged route after a refused request (mirrored=%s)',
    async (mirrored) => {
      mocks.layout.mockResolvedValue({ ...layout, ledPlacement: 'below' });
      upperMapping();
      const { result, rerender } = renderHook(({ enabled }) => useUpperSender(enabled), {
        initialProps: { enabled: false },
      });
      expect(await result.current.send('p7r1')).toBe(true);
      expect(await result.current.send('p8r1', mirrored)).toBe(false);
      rerender({ enabled: true });
      await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(2));
      expect(mocks.show.mock.lastCall?.[0]).toEqual([2, 5]);
    },
  );

  it('never clears after credentials change while the native driver loads', async () => {
    let finishLoading!: (driver: string) => void;
    mocks.loadDriver.mockReturnValueOnce(
      new Promise((resolve) => {
        finishLoading = resolve;
      }),
    );
    const { result } = renderHook(() => useSender());
    const pending = result.current.send('');
    await vi.waitFor(() => expect(mocks.loadDriver).toHaveBeenCalled());
    act(() => {
      mocks.credential++;
      mocks.credentialChanged?.();
    });
    finishLoading('wled-driver');
    expect(await pending).toBe(false);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it.each([
    ['wled', 'http://wall.local'],
    ['wled-ble', 'wled-ble:wled-aabbccddeeff'],
  ] as const)(
    'lights a %s wall at its brightness and auto-off, and hands a change to the open session',
    async (type, url) => {
      mocks.settings.mockResolvedValue({
        enabled: true,
        controller: { type, url },
        brightness: 200,
        autoOffMinutes: 30,
      });
      const { result } = renderHook(() => useSender());
      expect(await result.current.send('p7r1')).toBe(true);
      expect(mocks.loadDriver).toHaveBeenCalledWith(type);
      expect(mocks.create).toHaveBeenLastCalledWith('wled-driver', url, { brightness: 200, autoOffMinutes: 30 });
      mocks.settings.mockResolvedValue({ enabled: true, controller: { type, url }, brightness: 90, autoOffMinutes: 0 });
      expect(await result.current.send('p7r2')).toBe(true);
      // Closing the session would switch the wall off before the next climb lights.
      expect(mocks.close).not.toHaveBeenCalled();
      expect(mocks.create).toHaveBeenCalledOnce();
      expect(mocks.setLighting).toHaveBeenCalledExactlyOnceWith({ brightness: 90, autoOffMinutes: 0 });
      expect(mocks.show).toHaveBeenCalledTimes(2);
    },
  );

  it('keeps catalog boards outside LAN setup', async () => {
    const { result } = renderHook(() => useSender('kilter'));
    expect(await result.current.send('p7r1')).toBeNull();
    expect(mocks.uuid).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('keeps a disabled registered wall virtual without a network identity read', async () => {
    mocks.registered = { wallUuid: 'spray-wall' };
    mocks.settings.mockResolvedValue({ enabled: false });
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBeNull();
    expect(mocks.uuid).not.toHaveBeenCalled();
    expect(mocks.payload).not.toHaveBeenCalled();
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.failure).not.toHaveBeenCalled();
  });

  it('addresses mapped physical indices with the route role color', async () => {
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.mapping).toHaveBeenCalledWith(layout, { width: 1000, height: 800 }, payload.holds);
    const hex = HOLD_STATE_MAP.spray[1].color.slice(1);
    const color = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    expect(mocks.show).toHaveBeenCalledWith(
      [2, 5],
      [
        { index: 2, color },
        { index: 5, color },
      ],
    );
  });

  it('uses the same role overrides as other board lights', async () => {
    const { result } = renderHook(() =>
      useSprayLedRouteSender({
        boardName: 'spray',
        layoutId: 42,
        onInvalidated: mocks.invalidate,
        colorOverrides: { STARTING: '#010203' },
      }),
    );
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.show.mock.calls[0][1]).toEqual([
      { index: 2, color: [1, 2, 3] },
      { index: 5, color: [1, 2, 3] },
    ]);
  });

  it.each([
    ['a stale calibration', 'p7r1', true],
    ['a missing hold', 'p8r1', false],
    ['a malformed route', 'not-frames', false],
  ])('refuses %s and says so', async (_refusal, frames, staleLayout) => {
    if (staleLayout) {
      mocks.layout.mockResolvedValueOnce({ ...layout, photoKey: 'old-version' });
    }
    const { result } = renderHook(() => useSender());
    expect(await result.current.send(frames)).toBe(false);
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.failure).toHaveBeenCalledTimes(1);
  });

  it('can explicitly clear before any route has been written', async () => {
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('')).toBe(true);
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    expect(mocks.payload).not.toHaveBeenCalled();
  });

  it('lights the rest of the route when a known hold deliberately has no LEDs', async () => {
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [
        { holdId: 7, holeIndices: [0], ledIds: ['a'], indices: [2], aboveLedIds: [], aboveIndices: [] },
        { holdId: 8, holeIndices: [], ledIds: [], indices: [], aboveLedIds: [], aboveIndices: [] },
      ],
    });
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1p8r1')).toBe(true);
    expect(mocks.show.mock.lastCall?.[0]).toEqual([2]);
    expect(mocks.failure).not.toHaveBeenCalled();
  });

  it('clears old lights rather than retaining a previous route when every known hold is unassigned', async () => {
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(true);
    mocks.show.mockClear();
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [{ holdId: 7, holeIndices: [], ledIds: [], indices: [], aboveLedIds: [], aboveIndices: [] }],
    });
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.clear).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it('never clears or acknowledges an empty assignment while another preview owns the wall', async () => {
    mocks.ownsLane = false;
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [{ holdId: 7, holeIndices: [], ledIds: [], indices: [], aboveLedIds: [], aboveIndices: [] }],
    });
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(false);
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.failure).not.toHaveBeenCalled();
  });

  it('still rejects an assigned but wholly unwired hold instead of confirming a partial route', async () => {
    mocks.mapping.mockReturnValue({
      holes: [],
      holds: [{ holdId: 7, holeIndices: [0], ledIds: ['a'], indices: [], aboveLedIds: [], aboveIndices: [] }],
    });
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(false);
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.failure).toHaveBeenCalledExactlyOnceWith();
  });

  it('refuses failure acknowledgements and closes the owned session', async () => {
    mocks.show.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(false);
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.failure).toHaveBeenCalledTimes(1);
  });

  it('does not show a failure when a setup preview takes the controller lane', async () => {
    mocks.show.mockResolvedValueOnce(false);
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(false);
    expect(mocks.failure).not.toHaveBeenCalled();
  });

  it('fences a late private payload after access is withdrawn', async () => {
    let complete!: (answer: typeof payload) => void;
    mocks.payload.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { result } = renderHook(() => useSender());
    const pending = result.current.send('p7r1');
    await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalled());
    act(() => {
      mocks.privacy = 'withdrawn';
      mocks.removal++;
      mocks.withdrawal?.(42);
    });
    complete(payload);
    expect(await pending).toBe(false);
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.failure).not.toHaveBeenCalled();
  });

  it('does not confirm an old wall after a board switch', async () => {
    let complete!: (answer: boolean) => void;
    mocks.show.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { result, rerender } = renderHook(({ id }) => useSender('spray', id), { initialProps: { id: 42 } });
    const pending = result.current.send('p7r1');
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalled());
    rerender({ id: 43 });
    complete(true);
    expect(await pending).toBe(false);
    expect(mocks.detach).toHaveBeenCalledTimes(1);
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it('shows one failure toast until a write succeeds again', async () => {
    mocks.show.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(false);
    expect(await result.current.send('p7r1')).toBe(false);
    expect(mocks.failure).toHaveBeenCalledTimes(1);
    expect(await result.current.send('p7r1')).toBe(true);
    mocks.show.mockRejectedValueOnce(new Error('offline'));
    expect(await result.current.send('p7r1')).toBe(false);
    expect(mocks.failure).toHaveBeenCalledTimes(2);
  });

  it('reads no controller settings until a write is asked for', () => {
    renderHook(() => useSender());
    expect(mocks.settings).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('keeps the wall lit through a lock and does not rewrite it on return', async () => {
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(true);
    mocks.invalidate.mockClear();
    act(() => mocks.background?.('inactive'));
    act(() => mocks.background?.('background'));
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.detach).not.toHaveBeenCalled();
    act(() => mocks.background?.('active'));
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('keeps lighting climbs while the app is in the background', async () => {
    const { result } = renderHook(() => useSender());
    act(() => mocks.background?.('background'));
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.show).toHaveBeenCalledTimes(1);
  });

  it('retries a write that failed while away once, without a toast', async () => {
    const { result } = renderHook(() => useSender());
    act(() => mocks.background?.('background'));
    mocks.show.mockRejectedValueOnce(new Error('suspended'));
    expect(await result.current.send('p7r1')).toBe(false);
    expect(mocks.failure).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
    act(() => mocks.background?.('active'));
    expect(mocks.invalidate).toHaveBeenCalledWith(true);
    mocks.invalidate.mockClear();
    act(() => mocks.background?.('background'));
    act(() => mocks.background?.('active'));
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it('lets go of the wall without touching its lights', async () => {
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(true);
    act(() => result.current.release());
    expect(mocks.detach).toHaveBeenCalledTimes(1);
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it('aborts in-flight writes and detaches without new writes on a credential change', async () => {
    let complete!: (answer: boolean) => void;
    mocks.show.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { result } = renderHook(() => useSender());
    const controller = new AbortController();
    const pending = result.current.send('p7r1', false, controller.signal);
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalled());
    controller.abort();
    complete(true);
    expect(await pending).toBe(false);
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(await result.current.send('p7r1')).toBe(true);
    act(() => {
      mocks.credential++;
      mocks.credentialChanged?.();
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.detach).toHaveBeenCalledTimes(1);
  });

  it('invalidates identical route frames when configuration is saved', async () => {
    const { result } = renderHook(() => useSender());
    expect(await result.current.send('p7r1')).toBe(true);
    act(() => mocks.configuration?.('spray-wall'));
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.invalidate).toHaveBeenLastCalledWith(true);
    expect(await result.current.send('p7r1')).toBe(true);
    expect(mocks.layout).toHaveBeenCalledTimes(2);
  });
});
