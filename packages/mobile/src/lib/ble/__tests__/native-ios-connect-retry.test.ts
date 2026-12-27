// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  prepareBoardConnection: vi.fn(),
  connectPreparedBoard: vi.fn(),
  getLastConnectDiagnosticsForDevice: vi.fn(),
  startScan: vi.fn(),
  stopScan: vi.fn(),
  disconnect: vi.fn(),
  addListener: vi.fn(),
  write: vi.fn(),
}));

vi.mock('../../../../modules/live-activity/src/index', () => ({ boardBleNative: native }));
const appState = vi.hoisted(() => ({ addEventListener: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: appState }));

import { NativeIosBleAdapter } from '../native-ios-adapter';
import { connectRetryProperties } from '../transport-diagnostics';
import { useIosConnectionRetry } from '../use-ios-connection-retry';

const configuration = { boardName: 'kilter', layoutId: 1, sizeId: 1, configKey: 'kilter::1::1::wall' };
const timeout = Object.assign(new Error('Bluetooth connection timed out'), { code: 'BLE_CONNECT_FAILED' });

function setup(retrySignal?: AbortSignal) {
  const picker = vi.fn(async () => 'selected');
  const canRetryConnection = vi.fn(() => true);
  const adapter = new NativeIosBleAdapter(picker, 'aurora', { canRetryConnection, retrySignal });
  return { picker, canRetryConnection, adapter };
}

async function startPendingRetry(signal: AbortSignal) {
  const { adapter } = setup(signal);
  const pending = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  native.connectPreparedBoard.mockImplementationOnce(() => {
    started.resolve();
    return pending.promise;
  });
  await adapter.prepareBoardConnection(configuration);
  const connection = adapter.requestAndConnect();
  await started.promise;
  return { adapter, connection, pending };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  native.prepareBoardConnection.mockResolvedValueOnce('first').mockResolvedValue('fresh');
  native.connectPreparedBoard.mockRejectedValueOnce(timeout).mockResolvedValue(undefined);
  native.getLastConnectDiagnosticsForDevice.mockResolvedValue(null);
  native.startScan.mockResolvedValue(undefined);
  native.stopScan.mockResolvedValue(undefined);
  native.disconnect.mockResolvedValue(undefined);
  native.addListener.mockReturnValue({ remove: vi.fn() });
});

afterEach(() => {
  Reflect.deleteProperty(native, 'connectPreparedBoardFirstAttempt');
  vi.useRealTimers();
});

describe('native iOS connection timeout during Put on board', () => {
  it('reconnects the same controller with a fresh token, one picker and one write-ready link', async () => {
    const { picker, adapter } = setup();
    await adapter.prepareBoardConnection(configuration);
    const connection = await adapter.requestAndConnect();

    expect(native.prepareBoardConnection.mock.calls).toEqual([[configuration], [configuration]]);
    expect(native.connectPreparedBoard.mock.calls).toEqual([
      ['selected', 'first'],
      ['selected', 'fresh'],
    ]);
    expect(picker).toHaveBeenCalledOnce();
    expect(native.startScan).toHaveBeenCalledOnce();
    expect(native.stopScan).toHaveBeenCalledOnce();
    expect(connection).toMatchObject({ deviceId: 'selected', retrySucceeded: true });
    expect(adapter.getLastConnectAttemptCount()).toBe(2);
    expect(connectRetryProperties(adapter)).toMatchObject({
      retried: true,
      iosFirstConnectFailure: 'unclassified_timeout',
    });
    expect(native.write).not.toHaveBeenCalled();
    await adapter.write(new Uint8Array([1]));
    expect(native.write).toHaveBeenCalledOnce();
  });

  it.each([
    ['BLE_LINK_TIMEOUT', 'link_timeout', 4000],
    ['BLE_SERVICES_TIMEOUT', 'services_timeout', 8000],
    ['BLE_CHARACTERISTIC_TIMEOUT', 'characteristic_timeout', 8000],
    ['BLE_SETUP_DISCONNECTED', 'setup_disconnect', 620],
  ] as const)(
    'retries %s once with the full deadline and preserves the first result',
    async (code, reason, elapsed) => {
      const { adapter, picker } = setup();
      const fastConnect = vi.fn(async () => {
        vi.advanceTimersByTime(elapsed);
        throw Object.assign(new Error('Native setup failed'), { code });
      });
      Object.assign(native, { connectPreparedBoardFirstAttempt: fastConnect });
      native.connectPreparedBoard.mockReset().mockImplementationOnce(async () => {
        vi.advanceTimersByTime(1750);
      });

      await adapter.prepareBoardConnection(configuration);
      const connection = await adapter.requestAndConnect();
      expect(fastConnect.mock.calls).toEqual([['selected', 'first']]);
      expect(native.connectPreparedBoard.mock.calls).toEqual([['selected', 'fresh']]);
      expect(picker).toHaveBeenCalledOnce();
      expect(connection.retrySucceeded).toBe(true);
      expect(connectRetryProperties(adapter)).toMatchObject({
        retried: true,
        iosFirstConnectMs: elapsed,
        iosFirstConnectFailure: reason,
      });
    },
  );

  it('uses the full deadline without an eligible foreground retry', async () => {
    const { adapter, canRetryConnection } = setup();
    canRetryConnection.mockReturnValue(false);
    const fastConnect = vi.fn();
    Object.assign(native, { connectPreparedBoardFirstAttempt: fastConnect });
    native.connectPreparedBoard.mockReset().mockResolvedValue(undefined);
    await adapter.prepareBoardConnection(configuration);
    await adapter.requestAndConnect();
    expect(fastConnect).not.toHaveBeenCalled();
    expect(native.connectPreparedBoard).toHaveBeenCalledWith('selected', 'first');
  });

  it('records a first success without a failure or retries', async () => {
    const { adapter } = setup();
    const fastConnect = vi.fn(async () => {
      vi.advanceTimersByTime(1700);
    });
    Object.assign(native, { connectPreparedBoardFirstAttempt: fastConnect });
    await adapter.prepareBoardConnection(configuration);
    await adapter.requestAndConnect();
    const diagnostics = connectRetryProperties(adapter);
    expect(diagnostics).toMatchObject({ retried: false, iosFirstConnectMs: 1700 });
    expect(diagnostics.iosFirstConnectFailure).toBeUndefined();
    expect(native.connectPreparedBoard).not.toHaveBeenCalled();
  });

  it('stops on a setup disconnect if the app has since left the foreground', async () => {
    const { adapter, canRetryConnection } = setup();
    const drop = Object.assign(new Error('Bluetooth connection failed during setup'), {
      code: 'BLE_SETUP_DISCONNECTED',
    });
    Object.assign(native, {
      connectPreparedBoardFirstAttempt: async () => {
        canRetryConnection.mockReturnValue(false);
        throw drop;
      },
    });
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toBe(drop);
    expect(native.connectPreparedBoard).not.toHaveBeenCalled();
    expect(connectRetryProperties(adapter)).toMatchObject({
      retried: false,
      iosFirstConnectFailure: 'setup_disconnect',
    });
  });

  it('reports a cancellation when the climber leaves before a short first attempt fails', async () => {
    const retry = new AbortController();
    const { adapter } = setup(retry.signal);
    const linkTimeout = Object.assign(new Error(timeout.message), { code: 'BLE_LINK_TIMEOUT' });
    Object.assign(native, {
      connectPreparedBoardFirstAttempt: async () => {
        retry.abort();
        throw linkTimeout;
      },
    });
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toThrow('Device selection cancelled');
    expect(native.connectPreparedBoard).not.toHaveBeenCalled();
    expect(native.prepareBoardConnection).toHaveBeenCalledOnce();
  });

  it('does not infer a stage or retry eligibility from an unknown failure code', async () => {
    const { adapter } = setup();
    const unrelated = Object.assign(new Error(timeout.message), { code: 'BLE_WRITE_FAILED' });
    Object.assign(native, { connectPreparedBoardFirstAttempt: vi.fn().mockRejectedValue(unrelated) });
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toBe(unrelated);
    expect(native.connectPreparedBoard).not.toHaveBeenCalled();
    expect(connectRetryProperties(adapter)).toMatchObject({ retried: false, iosFirstConnectFailure: 'other' });
  });

  it('surfaces a second timeout with the final token and stops', async () => {
    const { adapter } = setup();
    native.connectPreparedBoard.mockRejectedValueOnce(timeout);
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toBe(timeout);
    expect(native.connectPreparedBoard).toHaveBeenCalledTimes(2);
    expect(native.getLastConnectDiagnosticsForDevice).toHaveBeenCalledWith('selected', 'fresh');
    expect(adapter.getLastConnectRetrySucceeded()).toBe(false);
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
  });

  it.each([
    'Device selection cancelled',
    'UART service was not found',
    'Bluetooth is not available',
    'Bluetooth connection attempt was superseded by a newer one',
    'BLE write timed out',
  ])('does not retry %s', async (message) => {
    const { adapter } = setup();
    native.connectPreparedBoard.mockReset().mockRejectedValue(new Error(message));
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toThrow(message);
    expect(native.prepareBoardConnection).toHaveBeenCalledOnce();
    expect(native.connectPreparedBoard).toHaveBeenCalledOnce();
  });

  it('leaves a newer adapter’s staged board alone when the timeout reaches JS late', async () => {
    const { adapter } = setup();
    const next = setup().adapter;
    native.connectPreparedBoard.mockReset().mockImplementationOnce(async () => {
      await next.prepareBoardConnection({ ...configuration, configKey: 'other' });
      throw timeout;
    });
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toBe(timeout);
    expect(native.prepareBoardConnection).toHaveBeenCalledTimes(2);
    expect(native.connectPreparedBoard).toHaveBeenCalledOnce();
    expect(native.disconnect).not.toHaveBeenCalled();
  });

  it('does not start a retry after the caller cancels or leaves the board', async () => {
    const { adapter, canRetryConnection } = setup();
    await adapter.prepareBoardConnection(configuration);
    canRetryConnection.mockReturnValue(false);
    await expect(adapter.requestAndConnect()).rejects.toBe(timeout);
    expect(native.prepareBoardConnection).toHaveBeenCalledOnce();
  });

  it('drops a retry superseded while staging a fresh token', async () => {
    const { adapter } = setup();
    await adapter.prepareBoardConnection(configuration);
    native.prepareBoardConnection.mockImplementationOnce(async () => {
      await adapter.disconnect();
      return 'stale';
    });
    await expect(adapter.requestAndConnect()).rejects.toThrow('superseded');
    expect(native.connectPreparedBoard).toHaveBeenCalledOnce();
  });

  it('releases a retry that became stale while native was connecting', async () => {
    const { adapter, canRetryConnection } = setup();
    native.connectPreparedBoard.mockImplementationOnce(async () => {
      canRetryConnection.mockReturnValue(false);
    });
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toThrow('superseded');
    expect(native.disconnect).toHaveBeenCalledOnce();
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
  });

  it.each(['board switch', 'background', 'unmount'])('cancels the native retry immediately on %s', async (event) => {
    const remove = vi.fn();
    appState.addEventListener.mockReturnValue({ remove });
    const hook = renderHook((wall: string) => useIosConnectionRetry(wall), { initialProps: 'wall-a' });
    const retry = new AbortController();
    hook.result.current.current = retry;
    const { adapter, connection, pending } = await startPendingRetry(retry.signal);
    const change = appState.addEventListener.mock.calls[0][1];
    hook.rerender('wall-a');
    change('inactive');
    expect(native.disconnect).not.toHaveBeenCalled();
    if (event === 'board switch') {
      hook.rerender('wall-b');
      hook.rerender('wall-a');
    } else if (event === 'background') {
      change('background');
      change('active');
    } else {
      hook.unmount();
    }
    // The bridge has not replied. Waiting for it gives Swift time to relight.
    expect(native.disconnect).toHaveBeenCalledOnce();
    if (event === 'background') {
      pending.reject(new Error('Bluetooth connection cancelled'));
    } else {
      pending.resolve();
    }
    await expect(connection).rejects.toThrow('Device selection cancelled');
    expect(adapter.getLastConnectRetrySucceeded()).toBe(false);
    expect(native.disconnect).toHaveBeenCalledOnce();
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
    hook.unmount();
    expect(remove).toHaveBeenCalled();
  });

  it('disconnects before the second native request settles and never again on late success', async () => {
    const retry = new AbortController();
    const { adapter, connection, pending } = await startPendingRetry(retry.signal);
    await adapter.disconnect();
    expect(native.disconnect).toHaveBeenCalledOnce();
    retry.abort();
    const newer = setup().adapter;
    newer.adoptConnection('newer');
    pending.resolve();
    await expect(connection).rejects.toThrow('superseded');
    expect(native.disconnect).toHaveBeenCalledOnce();
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
  });

  it.each(['adoption', 'preparation'])('leaves a newer %s alone on cancellation and settlement', async (event) => {
    const retry = new AbortController();
    const { adapter, connection, pending } = await startPendingRetry(retry.signal);
    const newer = setup().adapter;
    if (event === 'adoption') {
      newer.adoptConnection('newer');
    } else {
      await newer.prepareBoardConnection({ ...configuration, configKey: 'other' });
    }
    retry.abort();
    await adapter.disconnect();
    expect(native.disconnect).not.toHaveBeenCalled();
    pending.resolve();
    await expect(connection).rejects.toThrow('superseded');
    expect(native.disconnect).not.toHaveBeenCalled();
    if (event === 'adoption') {
      await newer.write(new Uint8Array([1]));
      expect(native.write).toHaveBeenCalledOnce();
    }
  });

  it('does not release a settled link when the retry signal fires later', async () => {
    const retry = new AbortController();
    const { adapter } = setup(retry.signal);
    await adapter.prepareBoardConnection(configuration);
    await adapter.requestAndConnect();
    retry.abort();
    expect(native.disconnect).not.toHaveBeenCalled();
    await adapter.write(new Uint8Array([1]));
  });

  it('never starts a second connect when cancelled while restaging', async () => {
    const retry = new AbortController();
    const { adapter } = setup(retry.signal);
    await adapter.prepareBoardConnection(configuration);
    native.prepareBoardConnection.mockImplementationOnce(async () => {
      retry.abort();
      return 'fresh';
    });
    await expect(adapter.requestAndConnect()).rejects.toThrow('Device selection cancelled');
    expect(native.connectPreparedBoard).toHaveBeenCalledOnce();
    expect(native.disconnect).not.toHaveBeenCalled();
  });

  it('does not retry a legacy connection without native token ownership', async () => {
    const { adapter } = setup();
    const connect = vi.fn().mockRejectedValue(timeout);
    const legacy = {
      prepareBoardConnection: native.prepareBoardConnection,
      connectPreparedBoard: native.connectPreparedBoard,
    };
    try {
      Object.assign(native, { prepareBoardConnection: undefined, connectPreparedBoard: undefined, connect });
      await expect(adapter.requestAndConnect()).rejects.toBe(timeout);
      expect(connect).toHaveBeenCalledOnce();
    } finally {
      Object.assign(native, legacy);
    }
  });

  it('does not reconnect on resume after a suspended timeout', async () => {
    const { adapter } = setup();
    native.connectPreparedBoard.mockReset().mockImplementationOnce(async () => {
      vi.advanceTimersByTime(60_000);
      throw timeout;
    });
    await adapter.prepareBoardConnection(configuration);
    await expect(adapter.requestAndConnect()).rejects.toBe(timeout);
    expect(native.prepareBoardConnection).toHaveBeenCalledOnce();
  });
});
