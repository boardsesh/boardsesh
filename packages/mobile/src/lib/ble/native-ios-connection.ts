import type { boardBleNative, NativeBlePrepareBoardConnectionOptions } from '../../../modules/live-activity/src/index';
import type { BleAdapterOptions } from './types';

type NativeBoard = NonNullable<typeof boardBleNative>;

// Every adapter talks to the same Swift manager. Preparing again disconnects
// its current board, so a late timeout must never restage over another picker.
// Keep only an identity here, not the adapter or its configuration.
let latestPreparation: symbol | undefined;

// Swift's connect timer is eight seconds. Allow time for the bridge to reply,
// but don't turn an old rejection delivered after suspension into a new connect.
const RETRY_START_WINDOW_MS = 12_000;

function isNativeConnectTimeout(error: unknown): boolean {
  // BoardBleModule rejects all prepared-connect errors with the same code.
  // Only BoardBleError.connectTimedOut has this description.
  return (
    error instanceof Error &&
    error.message === 'Bluetooth connection timed out' &&
    (!('code' in error) || error.code === 'BLE_CONNECT_FAILED')
  );
}

export class NativeIosConnection {
  private generation = Symbol();
  private configuration?: NativeBlePrepareBoardConnectionOptions;
  private state: 'none' | 'pending' | 'ready' | 'failed' = 'none';
  private token?: string;
  private cancelPendingRetry?: () => Promise<void> | undefined;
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

    const startedAt = Date.now();
    const { canRetryConnection: canRetry, retrySignal } = options;
    const retryIsFresh = () => {
      const elapsed = Date.now() - startedAt;
      return elapsed >= 0 && elapsed <= RETRY_START_WINDOW_MS;
    };
    this.attempts = 1;
    try {
      const result = await native.connectPreparedBoard(deviceId, this.token);
      this.assertCurrent(generation);
      return result;
    } catch (error) {
      if (isNativeConnectTimeout(error) && retrySignal?.aborted) {
        throw new Error('Device selection cancelled');
      }
      if (
        !isNativeConnectTimeout(error) ||
        generation !== this.generation ||
        generation !== latestPreparation ||
        !canRetry?.() ||
        !retryIsFresh()
      ) {
        throw error;
      }
    }

    // Swift consumes its token on failure. Stage the same configuration and
    // reuse the selected peripheral. The native cancellation barrier orders
    // the second connect behind the first one's terminal callback.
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
