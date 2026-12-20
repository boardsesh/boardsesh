import { once } from 'node:events';
import { createServer, Socket, type AddressInfo } from 'node:net';
import { setTimeout as scheduleTimeout } from 'node:timers';
import { describe, expect, it } from 'vitest';
import {
  createOwnedConnectorRegistry,
  type NativeConnector,
  type NativeConnectorCallback,
  type NativeConnectorOptions,
  type OwnedConnectorOptions,
} from '../../packages/web/partner-oauth-e2e/native-silent-connectors';

const proxy = new URL('http://127.0.0.1:12345');
const endpoint: NativeConnectorOptions = {
  hostname: '127.0.0.1',
  host: proxy.host,
  protocol: 'http:',
  port: proxy.port,
};

function owner(overrides: Partial<OwnedConnectorOptions> = {}) {
  const controller = overrides.controller ?? new AbortController();
  const deadlineError = new Error('Owned deadline');
  const failures: unknown[] = [];
  let primary: unknown;
  const options: OwnedConnectorOptions = {
    controller,
    capturedBudget: 1000,
    expiresAt: performance.now() + 2000,
    proxy,
    deadlineError,
    failures,
    recordPromise: () => undefined,
    live: () => {
      if (controller.signal.aborted) {
        throw controller.signal.reason;
      }
    },
    rememberPrimary: (error) => {
      primary ??= error;
    },
    getPrimary: () => primary,
    isCleaningUp: () => false,
    ...overrides,
  };
  return {
    options,
    controller,
    deadlineError,
    failures,
    get primary() {
      return primary;
    },
  };
}

describe('native silent owned connectors', () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid captured R=%s before any Socket creation',
    (capturedBudget) => {
      let constructions = 0;
      const state = owner({
        capturedBudget,
        io: {
          createSocket: () => {
            constructions += 1;
            return new Socket();
          },
        },
      });
      expect(() => createOwnedConnectorRegistry(state.options)).toThrow();
      expect(constructions).toBe(0);
      expect(state.primary).toMatchObject({ code: 'NATIVE_SILENT_ABORT' });
    },
  );

  it('keeps the original expired or pre-aborted error before I/O', () => {
    const expired = owner({ expiresAt: performance.now() - 1 });
    let expiredError: unknown;
    try {
      createOwnedConnectorRegistry(expired.options);
    } catch (error) {
      expiredError = error;
    }
    expect(expiredError).toBe(expired.deadlineError);
    const controller = new AbortController();
    const original = new Error('Owned pre-abort');
    controller.abort(original);
    const aborted = owner({ controller });
    expect(() => createOwnedConnectorRegistry(aborted.options)).toThrow(original);
    expect(aborted.primary).toBe(original);
  });

  it('settles a throwing public connector once with its original error', async () => {
    const state = owner();
    const registry = createOwnedConnectorRegistry(state.options);
    const original = new Error('Owned connector throw');
    let calls = 0;
    let received: unknown;
    const provided: NativeConnector = () => {
      throw original;
    };
    try {
      registry.transparent(provided)(endpoint, (error, _socket) => {
        calls += 1;
        received = error;
      });
      await registry.join();
      expect(calls).toBe(1);
      expect(received).toBe(original);
      expect(state.primary).toBe(original);
      expect(registry.pendingCount()).toBe(0);
      expect(state.failures).toEqual([]);
    } finally {
      registry.destroy();
      await registry.join();
      registry.dispose();
    }
  });

  it('claims before a reentrant callback and joins a throwing synchronous delegate', async () => {
    const state = owner();
    const registry = createOwnedConnectorRegistry(state.options);
    const original = new Error('Owned connector error');
    const secondary = new Error('Owned delegate throw');
    let callback: NativeConnectorCallback | undefined;
    let calls = 0;
    let delegateReturned = false;
    const provided: NativeConnector = (_options, delegate) => {
      callback = delegate;
    };
    try {
      registry.transparent(provided)(endpoint, () => {
        calls += 1;
        callback?.(original, null);
        delegateReturned = true;
        throw secondary;
      });
      callback?.(original, null);
      await registry.join();
      expect(calls).toBe(1);
      expect(delegateReturned).toBe(true);
      expect(state.primary).toBe(original);
      expect(state.failures).toHaveLength(2);
      expect(state.failures[0]).toMatchObject({ code: 'NATIVE_SILENT_CLEANUP' });
      expect(state.failures[1]).toBe(secondary);
      expect(registry.pendingCount()).toBe(0);
    } finally {
      registry.destroy();
      await registry.join();
      registry.dispose();
    }
  });

  it('rejects a late plain invocation without allocating a Socket or timer', async () => {
    let constructions = 0;
    const state = owner({
      io: {
        createSocket: () => {
          constructions += 1;
          return new Socket();
        },
      },
    });
    const registry = createOwnedConnectorRegistry(state.options);
    const original = new Error('Owned operation stop');
    state.options.rememberPrimary(original);
    registry.destroy(original);
    let received: unknown;
    let calls = 0;
    try {
      registry.plain(endpoint, (error, _socket) => {
        received = error;
        calls += 1;
      });
      await registry.join();
      expect(calls).toBe(1);
      expect(received).toBe(original);
      expect(constructions).toBe(0);
      expect(registry.timerCount()).toBe(0);
      expect(registry.pendingCount()).toBe(0);
    } finally {
      registry.dispose();
    }
  });

  it.each([
    { capturedBudget: 200, expectedDelay: 175 },
    { capturedBudget: 2000, expectedDelay: 975 },
  ])(
    'caps captured R=$capturedBudget without restarting the phase budget',
    async ({ capturedBudget, expectedDelay }) => {
      const sockets: Socket[] = [];
      const server = createServer((socket) => {
        sockets.push(socket);
        socket.resume();
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address() as AddressInfo;
      const actualProxy = new URL(`http://127.0.0.1:${address.port}`);
      let now = 100;
      const delays: number[] = [];
      const state = owner({
        capturedBudget,
        expiresAt: 1100,
        proxy: actualProxy,
        io: {
          now: () => now,
          createSocket: (options) => {
            now += 25;
            return new Socket(options);
          },
          setTimeout: (callback, milliseconds) => {
            delays.push(milliseconds);
            return scheduleTimeout(callback, milliseconds);
          },
        },
      });
      const registry = createOwnedConnectorRegistry(state.options);
      let raw: Socket | undefined;
      try {
        await new Promise<void>((complete, reject) =>
          registry.plain({ ...endpoint, host: actualProxy.host, port: actualProxy.port }, (error, socket) => {
            if (error) {
              reject(error);
              return;
            }
            raw = socket;
            complete();
          }),
        );
        expect(delays).toEqual([expectedDelay]);
        expect(registry.timerCount()).toBe(0);
        expect(registry.pendingCount()).toBeGreaterThan(0);
        const original = new Error('Owned raw close');
        state.controller.abort(original);
        await registry.join();
        expect(raw?.closed).toBe(true);
        expect(raw?.destroyed).toBe(true);
        expect(registry.pendingCount()).toBe(0);
        expect(registry.timerCount()).toBe(0);
        expect(state.primary).toBe(original);
      } finally {
        registry.destroy();
        await registry.join();
        registry.dispose();
        for (const socket of sockets) {
          socket.destroy();
        }
        await new Promise<void>((complete, reject) =>
          server.close((error) => {
            if (error) {
              reject(error);
              return;
            }
            complete();
          }),
        );
      }
    },
  );
});
