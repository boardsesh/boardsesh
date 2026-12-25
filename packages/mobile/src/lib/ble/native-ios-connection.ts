import type { boardBleNative, NativeBlePrepareBoardConnectionOptions } from '../../../modules/live-activity/src/index';
import type { BleAdapterOptions, IosFirstConnectDiagnostics } from './types';

type NativeBoard = NonNullable<typeof boardBleNative>;

// Every adapter talks to the same Swift manager. Preparing again disconnects
// its current board, so a late timeout must never restage over another picker.
// Keep only an identity here, not the adapter or its configuration.
let latestPreparation: symbol | undefined;

// Swift allows up to eight seconds for setup. Leave time for the bridge,
// but don't turn an old rejection delivered after suspension into a new connect.
const RETRY_START_WINDOW_MS = 12_000;

function firstFailure(error: unknown): NonNullable<IosFirstConnectDiagnostics['iosFirstConnectFailure']> {
  if (!(error instanceof Error)) {
    return 'other';
  }
  const code = 'code' in error ? error.code : undefined;
  switch (code) {
    case 'BLE_LINK_TIMEOUT':
      return 'link_timeout';
    case 'BLE_SERVICES_TIMEOUT':
      return 'services_timeout';
    case 'BLE_CHARACTERISTIC_TIMEOUT':
      return 'characteristic_timeout';
    case 'BLE_SETUP_DISCONNECTED':
      return 'setup_disconnect';
    case 'BLE_CONNECT_FAILED':
    case undefined:
      // Older binaries and a request waiting on an earlier cancellation
      // share one timeout message. Never infer a stage from elapsed time.
      return error.message === 'Bluetooth connection timed out' ? 'unclassified_timeout' : 'other';
    default:
      return 'other';
  }
}

export class NativeIosConnection {
  private generation = Symbol();
  private configuration?: NativeBlePrepareBoardConnectionOptions;
  private state: 'none' | 'pending' | 'ready' | 'failed' = 'none';
  private token?: string;
  private cancelPendingRetry?: () => Promise<void> | undefined;
  firstConnect?: IosFirstConnectDiagnostics;
  attempts = 0;
  retrySucceeded = false;

  invalidate() {
    const disconnect = this.cancelPendingRetry?.();
    this.reset();
    return disconnect;
  }

  private reset() {
    this.cancelPendingRetry = undefined;
    this.generation = Symbol();
    this.configuration = undefined;
    this.token = undefined;
    this.state = 'none';
  }

  adopt() {
    this.reset();
    latestPreparation = this.generation;
  }

  async prepare(native: NativeBoard, configuration: NativeBlePrepareBoardConnectionOptions) {
    this.reset();
    const generation = this.generation;
    latestPreparation = generation;
    this.state = 'pending';
    try {
      if (native.prepareBoardConnection && native.connectPreparedBoard) {
        const token = await native.prepareBoardConnection(configuration);
        this.assertCurrent(generation);
        if (!token) {
          throw new Error('Native board connection preparation returned no token');
        }
        this.token = token;
        this.configuration = configuration;
      } else {
        // Even an adapter without a JS-owned link has to forget the singleton's
        // old pairing before staging another encoder on legacy binaries.
        await native.disconnect();
        this.assertCurrent(generation);
        await native.configureBoard(configuration);
      }
      this.assertCurrent(generation);
      this.state = 'ready';
    } catch (error) {
      if (generation === this.generation) {
        this.state = 'failed';
      }
      throw error;
    }
  }

  beginSelection(usesPreparedConnection: boolean) {
    if (this.state === 'pending' || this.state === 'failed' || (usesPreparedConnection && !this.token)) {
      throw new Error('Board connection is not prepared');
    }
    this.firstConnect = undefined;
    this.attempts = 0;
    this.retrySucceeded = false;
    return this.generation;
  }

  tokenFor(generation: symbol) {
    this.assertCurrent(generation);
    return this.token;
  }

  private assertCurrent(generation: symbol) {
    if (generation !== this.generation) {
      throw new Error('Board connection preparation superseded');
    }
  }

  async connect(native: NativeBoard, deviceId: string, generation: symbol, options: BleAdapterOptions) {
    this.assertCurrent(generation);
    const configuration = this.configuration;
    if (!configuration || !this.token) {
      this.attempts = 1;
      await native.connect(deviceId);
      this.assertCurrent(generation);
      return;
    }
    if (!native.connectPreparedBoard || !native.prepareBoardConnection) {
      throw new Error('Board connection is not prepared');
    }

    const { canRetryConnection: canRetry, retrySignal } = options;
    const useShortDeadline = typeof native.connectPreparedBoardFirstAttempt === 'function' && canRetry?.() === true;
    const startedAt = Date.now();
    const retryIsFresh = () => {
      const elapsed = Date.now() - startedAt;
      return elapsed >= 0 && elapsed <= RETRY_START_WINDOW_MS;
    };
    this.attempts = 1;
    try {
      const result = await (useShortDeadline && native.connectPreparedBoardFirstAttempt
        ? native.connectPreparedBoardFirstAttempt(deviceId, this.token)
        : native.connectPreparedBoard(deviceId, this.token));
      this.assertCurrent(generation);
      this.firstConnect = { iosFirstConnectMs: Math.max(0, Date.now() - startedAt) };
      return result;
    } catch (error) {
      const failure = firstFailure(error);
      const retryable = failure !== 'other' && (useShortDeadline || failure === 'unclassified_timeout');
      if (retryable && retrySignal?.aborted) {
        throw new Error('Device selection cancelled');
      }
      if (generation !== this.generation) {
        throw error;
      }
      this.firstConnect = {
        iosFirstConnectMs: Math.max(0, Date.now() - startedAt),
        iosFirstConnectFailure: failure,
      };
      if (
        !retryable ||
        generation !== latestPreparation ||
        !canRetry?.() ||
        !retryIsFresh()
      ) {
        throw error;
      }
    }

    // Swift consumes its token on failure. Reuse the selected peripheral.
    // A timeout waits behind native cancellation. A confirmed setup drop
    // already delivered its terminal callback, so it can retry immediately.
    const freshToken = await native.prepareBoardConnection(configuration);
    this.assertCurrent(generation);
    if (retrySignal?.aborted) {
      throw new Error('Device selection cancelled');
    }
    if (generation !== latestPreparation || !canRetry() || !retryIsFresh()) {
      throw new Error('Board connection preparation superseded');
    }
    if (!freshToken || freshToken === this.token) {
      throw new Error('Native board connection preparation returned no fresh token');
    }
    this.token = freshToken;
    this.attempts = 2;
    // Swift can relight the wall before this promise resolves. Cancel on
    // invalidation, while the native connection is still pending. A different
    // preparation or adoption now owns the singleton and must be left alone.
    let disconnect: Promise<void> | undefined;
    const cancel = () => {
      if (generation === this.generation && generation === latestPreparation) {
        disconnect ??= native.disconnect().catch(() => {});
      }
      return disconnect;
    };
    this.cancelPendingRetry = cancel;
    retrySignal?.addEventListener('abort', cancel);
    try {
      const result = await native.connectPreparedBoard(deviceId, freshToken);
      if (generation !== latestPreparation || generation !== this.generation || !canRetry() || retrySignal?.aborted) {
        await cancel();
        throw new Error('Board connection preparation superseded');
      }
      this.retrySucceeded = true;
      return result;
    } catch (error) {
      if (retrySignal?.aborted) {
        throw new Error('Device selection cancelled');
      }
      throw error;
    } finally {
      retrySignal?.removeEventListener('abort', cancel);
      if (this.cancelPendingRetry === cancel) {
        this.cancelPendingRetry = undefined;
      }
    }
  }
}
