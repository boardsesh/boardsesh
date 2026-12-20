import { Socket, type SocketConstructorOpts } from 'node:net';
import { clearTimeout as cancelTimeout, setTimeout as scheduleTimeout } from 'node:timers';
import { errors, type buildConnector } from 'undici';

export type NativeConnector = buildConnector.connector;
export type NativeConnectorOptions = buildConnector.Options;
export type NativeConnectorCallback = buildConnector.Callback;
export type NativeSocketOptions = SocketConstructorOpts & { highWaterMark: number };

export interface NativeConnectorIO {
  now?: () => number;
  createSocket?: (options: NativeSocketOptions) => Socket;
  setTimeout?: (callback: () => void, milliseconds: number) => ReturnType<typeof scheduleTimeout>;
  clearTimeout?: (handle: ReturnType<typeof scheduleTimeout>) => void;
}

export interface OwnedConnectorOptions {
  controller: AbortController;
  expiresAt: number;
  capturedBudget: number;
  proxy: URL;
  deadlineError: Error;
  recordPromise: (promise: PromiseLike<unknown>) => unknown;
  live: () => void;
  rememberPrimary: (error: unknown) => void;
  getPrimary: () => unknown;
  failures: unknown[];
  isCleaningUp: () => boolean;
  io?: NativeConnectorIO;
}

function failure(code: 'NATIVE_SILENT_ABORT' | 'NATIVE_SILENT_CLEANUP') {
  return Object.assign(new Error('Native silent HTTP connector failed.'), { code });
}

/** Own the proxy TCP socket before connect, including after target TLS detaches. */
export function createOwnedConnectorRegistry({
  controller,
  expiresAt,
  capturedBudget,
  proxy,
  deadlineError,
  recordPromise,
  live,
  rememberPrimary,
  getPrimary,
  failures,
  isCleaningUp,
  io = {},
}: OwnedConnectorOptions) {
  const now = io.now ?? (() => performance.now());
  const createSocket = io.createSocket ?? ((options: NativeSocketOptions) => new Socket(options));
  const setTimer: NonNullable<NativeConnectorIO['setTimeout']> = io.setTimeout ?? scheduleTimeout;
  const clearTimer: NonNullable<NativeConnectorIO['clearTimeout']> = io.clearTimeout ?? cancelTimeout;
  const expectedProxy = new URL(proxy);
  const rawSockets = new Map<Socket, object>();
  const phaseTimers = new Map<object, { handle: ReturnType<typeof scheduleTimeout> }>();
  const work = new Set<Promise<void>>();
  const promiseRecords: { settled: boolean }[] = [];
  let closing = false;

  const rejectConstruction = (error: unknown): never => {
    rememberPrimary(error);
    throw error;
  };
  if (!Number.isFinite(capturedBudget) || capturedBudget <= 0) {
    rejectConstruction(failure('NATIVE_SILENT_ABORT'));
  }
  if (!Number.isFinite(expiresAt)) {
    rejectConstruction(failure('NATIVE_SILENT_ABORT'));
  }
  if (controller.signal.aborted) {
    rejectConstruction(controller.signal.reason ?? failure('NATIVE_SILENT_ABORT'));
  }
  if (now() >= expiresAt) {
    rejectConstruction(deadlineError);
  }
  if (
    expectedProxy.protocol !== 'http:' ||
    expectedProxy.hostname !== '127.0.0.1' ||
    !expectedProxy.port ||
    expectedProxy.username ||
    expectedProxy.password ||
    expectedProxy.search ||
    expectedProxy.hash
  ) {
    rejectConstruction(failure('NATIVE_SILENT_ABORT'));
  }

  const track = (promise: PromiseLike<unknown>) => {
    const record = { settled: false };
    promiseRecords.push(record);
    const observed = Promise.resolve(promise).then(
      () => {
        record.settled = true;
      },
      () => {
        record.settled = true;
      },
    );
    work.add(observed);
    recordPromise(promise);
  };
  const clearPhaseTimer = (record: object) => {
    const timer = phaseTimers.get(record);
    if (!timer) {
      return;
    }
    clearTimer(timer.handle);
    phaseTimers.delete(record);
  };
  const destroy = (error?: unknown) => {
    closing = true;
    for (const [socket, record] of rawSockets) {
      clearPhaseTimer(record);
      try {
        socket.destroy(error as Error | undefined);
      } catch (thrown) {
        if (!getPrimary()) {
          rememberPrimary(thrown);
        } else if (getPrimary() !== thrown) {
          failures.push(thrown);
        }
      }
    }
  };
  const onAbort = () => {
    rememberPrimary(controller.signal.reason ?? failure('NATIVE_SILENT_ABORT'));
    destroy(getPrimary());
  };
  controller.signal.addEventListener('abort', onAbort, { once: true });
  const assertLive = () => {
    if (!controller.signal.aborted && now() >= expiresAt) {
      rememberPrimary(deadlineError);
      controller.abort(deadlineError);
    }
    if (controller.signal.aborted || closing || isCleaningUp()) {
      throw controller.signal.reason ?? getPrimary() ?? failure('NATIVE_SILENT_ABORT');
    }
    live();
  };
  const thrownDelegate = (error: unknown) => {
    if (getPrimary() && getPrimary() !== error) {
      failures.push(error);
    } else {
      rememberPrimary(error);
    }
    controller.abort(getPrimary());
    destroy(getPrimary());
  };
  const callbackObservation = (delegate: NativeConnectorCallback) => {
    const record = { callbackClaimed: false };
    let complete!: () => void;
    track(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    const deliver = (error: unknown, socket: Socket | null) => {
      if (record.callbackClaimed) {
        thrownDelegate(failure('NATIVE_SILENT_CLEANUP'));
        return;
      }
      record.callbackClaimed = true;
      if (error) {
        rememberPrimary(error);
      }
      try {
        delegate(...([error, socket ?? null] as Parameters<NativeConnectorCallback>));
      } catch (thrown) {
        thrownDelegate(thrown);
      } finally {
        // The actual Client delegate is synchronous; join its invocation only.
        complete();
      }
    };
    return { record, deliver };
  };
  const transparent =
    (provided: NativeConnector): NativeConnector =>
    (endpoint, delegate) => {
      const { record, deliver } = callbackObservation(delegate);
      const settle = (error: Error | null, socket: Socket | null) => {
        deliver(error, socket);
        if (error) {
          controller.abort(getPrimary());
          destroy(getPrimary());
        }
      };
      try {
        assertLive();
        // Public connector return is void. The supplied target TLS path is intact.
        provided(endpoint, settle);
      } catch (error) {
        if (!record.callbackClaimed) {
          settle(error as Error, null);
        } else {
          thrownDelegate(error);
        }
      }
    };
  const plain: NativeConnector = (endpoint, delegate) => {
    const { record: callbackRecord, deliver } = callbackObservation(delegate);
    const phaseStarted = now();
    const phaseExpires = phaseStarted + capturedBudget;
    let socket: Socket;
    let socketRecord: object | undefined;
    const fail = (error: unknown) => {
      rememberPrimary(error);
      if (socketRecord) {
        clearPhaseTimer(socketRecord);
      }
      if (!callbackRecord.callbackClaimed) {
        deliver(error, null);
      }
      controller.abort(getPrimary());
      destroy(getPrimary());
    };
    try {
      assertLive();
      if (
        endpoint.protocol !== 'http:' ||
        endpoint.hostname !== '127.0.0.1' ||
        String(endpoint.port) !== expectedProxy.port ||
        (endpoint.host && endpoint.host !== expectedProxy.host) ||
        endpoint.socketPath != null ||
        endpoint.httpSocket != null
      ) {
        throw failure('NATIVE_SILENT_ABORT');
      }
      if (phaseExpires <= now()) {
        throw new errors.ConnectTimeoutError('Native silent HTTP connect timed out.');
      }
      socket = createSocket({ highWaterMark: 64 * 1024 });
      socketRecord = {};
      const ownedRecord = socketRecord;
      rawSockets.set(socket, ownedRecord);
      const guard = (error: Error) => {
        clearPhaseTimer(ownedRecord);
        if (!callbackRecord.callbackClaimed) {
          fail(error);
        } else if (!closing && !isCleaningUp() && !controller.signal.aborted) {
          rememberPrimary(error);
          controller.abort(getPrimary());
        }
      };
      socket.on('error', guard);
      track(
        new Promise<void>((resolve) => {
          socket.once('close', () => {
            clearPhaseTimer(ownedRecord);
            if (!callbackRecord.callbackClaimed) {
              fail(controller.signal.reason ?? new errors.SocketError('Native silent HTTP connection closed early.'));
            }
            socket.off('error', guard);
            resolve();
          });
        }),
      );
      socket.once('connect', () => {
        clearPhaseTimer(ownedRecord);
        if (controller.signal.aborted || closing || isCleaningUp()) {
          fail(controller.signal.reason ?? getPrimary() ?? failure('NATIVE_SILENT_ABORT'));
        } else {
          deliver(null, socket);
        }
      });
      socket.setKeepAlive(true, 60000);
      socket.setNoDelay(true);
      const remainingPhase = phaseExpires - now();
      const remainingOperation = expiresAt - now();
      if (remainingOperation <= 0) {
        throw deadlineError;
      }
      if (remainingPhase <= 0) {
        throw new errors.ConnectTimeoutError('Native silent HTTP connect timed out.');
      }
      const handle = setTimer(
        () => {
          let error: Error;
          if (now() >= expiresAt) {
            error = deadlineError;
          } else {
            error = new errors.ConnectTimeoutError('Native silent HTTP connect timed out.');
          }
          fail(error);
        },
        Math.min(remainingPhase, remainingOperation),
      );
      phaseTimers.set(ownedRecord, { handle });
      assertLive();
      socket.connect({
        host: endpoint.hostname,
        port: Number(endpoint.port),
        localAddress: endpoint.localAddress ?? undefined,
      });
    } catch (error) {
      if (!callbackRecord.callbackClaimed) {
        fail(error);
      } else {
        thrownDelegate(error);
      }
    }
  };
  return {
    plain,
    transparent,
    destroy,
    async join() {
      let count = -1;
      while (count !== work.size) {
        count = work.size;
        await Promise.all(work);
      }
    },
    pendingCount: () => promiseRecords.filter((record) => !record.settled).length,
    timerCount: () => phaseTimers.size,
    dispose() {
      controller.signal.removeEventListener('abort', onAbort);
    },
  };
}
