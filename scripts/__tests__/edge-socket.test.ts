/// <reference types="node" />

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import {
  describeTransportError,
  describeTransportPort,
  type EdgeTransportObservation,
} from '../../packages/web/partner-oauth-e2e/edge';
import {
  describeHttpErrorFrame,
  type NativeHttpObservation,
} from '../../packages/web/partner-oauth-e2e/http-transport-diagnostics';

const fixturePath = fileURLToPath(new URL('./fixtures/edge-socket.ts', import.meta.url));
const edgePath = fileURLToPath(new URL('../../packages/web/partner-oauth-e2e/edge.ts', import.meta.url));
const tsxLoader = createRequire(import.meta.url).resolve('tsx');

async function runFixture(
  scenario: string,
  resetMode: string,
  observationMode?: 'capture' | 'throw' | 'inspect-default' | 'default' | 'fatal' | 'fatal-default',
) {
  const scratchDirectory = mkdtempSync(join(tmpdir(), 'boardsesh-edge-socket-'));
  try {
    return await new Promise<{
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          '--import',
          tsxLoader,
          fixturePath,
          edgePath,
          scenario,
          resetMode,
          scratchDirectory,
          ...(observationMode ? [observationMode] : []),
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr += chunk;
      });
      const timeout = setTimeout(() => child.kill('SIGKILL'), 10_000);
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('close', (exitCode, signal) => {
        clearTimeout(timeout);
        resolve({ exitCode, signal, stdout, stderr });
      });
    });
  } finally {
    rmSync(scratchDirectory, { recursive: true, force: true });
  }
}

describe('edge ownership of rejected connection errors', () => {
  it.each([
    ['connect-host', 'peer-reset'],
    ['connect-port', 'peer-reset'],
    ['upgrade-host', 'peer-close'],
  ])(
    'keeps serving after %s closes with %s',
    async (scenario, resetMode) => {
      const childResult = await runFixture(scenario, resetMode);
      expect(childResult, childResult.stderr).toMatchObject({ exitCode: 0, signal: null });
      expect(JSON.parse(childResult.stdout.trim())).toEqual({
        scenario,
        resetMode,
        protocolRefused: true,
        healthyStatus: 200,
        closed: true,
      });
    },
    15_000,
  );

  it.each(['capture', 'throw'] as const)(
    'keeps approved and rejected transport behavior with a %s observer',
    async (observationMode) => {
      const childResult = await runFixture('connect-host', 'peer-reset', observationMode);
      expect(childResult, childResult.stderr).toMatchObject({ exitCode: 0, signal: null });
      expect(childResult.stderr).not.toContain('secret');
      const result = JSON.parse(childResult.stdout.trim()) as {
        observations: unknown[];
        failedTlsObservations: Array<{ event: string }>;
        listenerAudits: unknown[];
        healthyStatus: number;
      };
      expect(result.healthyStatus).toBe(200);
      expect(result.observations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ event: 'connect-refused', status: 403, host: 'other' }),
          expect.objectContaining({ event: 'tunnel-connected', host: 'www' }),
          expect.objectContaining({ event: 'tls-tcp-connected', listener: 'browser' }),
          expect.objectContaining({ event: 'tls-secure', listener: 'browser' }),
          expect.objectContaining({ event: 'http-received', path: '/api/auth/oauth2/authorize', method: 'GET' }),
          expect.objectContaining({ event: 'http-received', path: 'other' }),
          expect.objectContaining({ event: 'upstream-response', path: '/api/auth/oauth2/authorize', status: 200 }),
          expect.objectContaining({ event: 'tls-tcp-closed' }),
        ]),
      );
      expect(result.failedTlsObservations).toEqual(
        expect.arrayContaining([expect.objectContaining({ event: 'tls-client-error', listener: 'app' })]),
      );
      expect(
        result.failedTlsObservations.some(({ event }) => event === 'tls-secure' || event === 'http-received'),
      ).toBe(false);
      expect(result.listenerAudits).toEqual([
        {
          builtInTlsErrorFirst: true,
          builtInTlsErrorPresent: true,
          tlsErrorsBefore: 1,
          tlsErrorsAfter: 2,
          secureBefore: 1,
          secureAfter: 2,
          httpErrorsUnchanged: true,
          serverErrorsUnchanged: true,
        },
        {
          builtInTlsErrorFirst: true,
          builtInTlsErrorPresent: true,
          tlsErrorsBefore: 1,
          tlsErrorsAfter: 2,
          secureBefore: 1,
          secureAfter: 2,
          httpErrorsUnchanged: true,
          serverErrorsUnchanged: true,
        },
      ]);
      expect(JSON.stringify(result.observations)).not.toContain('secret');
    },
    15_000,
  );

  it('leaves default HTTPS listeners unchanged when diagnostics are disabled', async () => {
    const childResult = await runFixture('connect-host', 'peer-reset', 'inspect-default');
    expect(childResult, childResult.stderr).toMatchObject({ exitCode: 0, signal: null });
    const result = JSON.parse(childResult.stdout.trim()) as { listenerAudits: unknown[]; observations?: unknown[] };
    expect(result.observations).toBeUndefined();
    expect(result.listenerAudits).toEqual(
      Array.from({ length: 2 }, () => ({
        builtInTlsErrorFirst: true,
        builtInTlsErrorPresent: true,
        tlsErrorsBefore: 1,
        tlsErrorsAfter: 1,
        secureBefore: 1,
        secureAfter: 1,
        httpErrorsUnchanged: true,
        serverErrorsUnchanged: true,
      })),
    );
  });

  it('reduces arbitrary error fields to a fixed code without inspecting their text', () => {
    expect(describeTransportError({ code: 'ECONNRESET', message: 'fixture-message-secret' })).toBe('ECONNRESET');
    expect(describeTransportError({ code: 'fixture-code-secret' })).toBe('other');
    expect(describeTransportError({ code: 'ERR_TLS_HANDSHAKE_TIMEOUT', message: 'fixture-message-secret' })).toBe(
      'ERR_TLS_HANDSHAKE_TIMEOUT',
    );
    expect(describeTransportError(new Error('fixture-message-secret'))).toBe('other');
    expect(
      describeTransportError({
        get code() {
          throw new Error('fixture-getter-secret');
        },
      }),
    ).toBe('other');
  });

  it.each(['capture', 'throw', 'default'] as const)(
    'correlates the actual API request and removes a %s observer before teardown',
    async (mode) => {
      const childResult = await runFixture('native-http', 'unused', mode);
      expect(childResult, childResult.stderr).toMatchObject({ exitCode: 0, signal: null });
      const result = JSON.parse(childResult.stdout.trim()) as {
        status: number;
        rejected: boolean;
        unchangedError: boolean;
        observations: NativeHttpObservation[];
        strictObservations: NativeHttpObservation[];
        destroyedRequestObservations: NativeHttpObservation[];
        budgetObservations: NativeHttpObservation[];
        requestBudgetObservations: NativeHttpObservation[];
        edgeObservations: EdgeTransportObservation[];
        afterSettleCount: number;
        channelsBefore: unknown;
        channelsAfter: unknown;
        closed: boolean;
      };
      expect(result).toMatchObject({ status: 302, rejected: true, unchangedError: true, closed: true });
      expect(result.channelsAfter).toEqual(result.channelsBefore);
      expect(result.observations).toHaveLength(result.afterSettleCount);
      expect(JSON.stringify(result)).not.toContain('secret');
      if (mode === 'default') {
        expect(result.observations).toEqual([]);
      } else {
        expect(result.observations).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              event: 'request-created',
              requestId: 1,
              requestDestroyed: false,
              requestAborted: false,
              hasAssignedSocket: false,
            }),
            expect.objectContaining({
              event: 'proxy-socket',
              requestId: 1,
              requestDestroyed: false,
              requestAborted: false,
              hasAssignedSocket: false,
            }),
            expect.objectContaining({ event: 'request-start', requestId: 1 }),
            expect.objectContaining({ event: 'socket-secure', requestId: 1 }),
            expect.objectContaining({ event: 'operation-settled', matchedRequests: 1 }),
          ]),
        );
        const proxyPort = result.observations.find(({ event }) => event === 'proxy-socket')?.localPort;
        expect(proxyPort).toBeGreaterThan(0);
        const tunnel = result.edgeObservations.find(
          ({ event, clientPort }) => event === 'tunnel-connected' && clientPort === proxyPort,
        );
        expect(tunnel?.tunnelPort).toBeGreaterThan(0);
        expect(result.edgeObservations).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ event: 'connect-received', clientPort: proxyPort }),
            expect.objectContaining({ event: 'tls-tcp-connected', remotePort: tunnel?.tunnelPort }),
            expect.objectContaining({ event: 'tls-secure', remotePort: tunnel?.tunnelPort }),
            expect.objectContaining({ event: 'http-received', remotePort: tunnel?.tunnelPort }),
            expect.objectContaining({ event: 'tls-tcp-closed', remotePort: tunnel?.tunnelPort }),
          ]),
        );
      }
      expect(result.strictObservations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ event: 'request-created', requestId: 1 }),
          expect.objectContaining({ event: 'request-error', requestId: 1 }),
          expect.objectContaining({ event: 'operation-settled', matchedRequests: 1 }),
        ]),
      );
      expect(result.strictObservations.some(({ event }) => event === 'socket-secure')).toBe(false);
      expect(result.strictObservations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'request-error',
            httpFrame: expect.any(String),
            requestDestroyed: expect.any(Boolean),
            requestAborted: expect.any(Boolean),
            hasAssignedSocket: expect.any(Boolean),
          }),
        ]),
      );
      expect(result.destroyedRequestObservations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'request-created',
            requestDestroyed: false,
            requestAborted: false,
            hasAssignedSocket: false,
          }),
          expect.objectContaining({
            event: 'request-error',
            errorCode: 'ECONNRESET',
            httpFrame: 'on-socket-destroy',
            requestDestroyed: true,
            requestAborted: false,
            hasAssignedSocket: false,
          }),
          expect.objectContaining({ event: 'operation-settled', matchedRequests: 1 }),
        ]),
      );
      expect(result.budgetObservations).toHaveLength(64);
      expect(result.budgetObservations.at(-1)).toMatchObject({
        event: 'diagnostics-truncated',
        targetMatchesExpected: true,
      });
      expect(result.requestBudgetObservations.length).toBeLessThanOrEqual(64);
      expect(result.requestBudgetObservations.at(-1)).toMatchObject({
        event: 'diagnostics-truncated',
        matchedRequests: 5,
        targetMatchesExpected: false,
      });
      expect(result.requestBudgetObservations.filter(({ event }) => event === 'request-created')).toHaveLength(4);
    },
    15_000,
  );

  it.each(['fatal', 'fatal-default'] as const)(
    'preserves an unhandled request error with %s diagnostics',
    async (mode) => {
      const childResult = await runFixture('native-http', 'unused', mode);
      expect(childResult).toMatchObject({ exitCode: 1, signal: null });
      expect(childResult.stderr).toContain("Unhandled 'error' event");
      expect(childResult.stderr).toContain('ECONNRESET');
      expect(childResult.stderr).not.toContain('fixture-observer-secret');
    },
    15_000,
  );

  it('emits only integer TCP ports in the valid range', () => {
    expect(describeTransportPort(1)).toBe(1);
    expect(describeTransportPort(65535)).toBe(65535);
    for (const port of [undefined, null, 0, -1, 65536, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 'fixture-secret']) {
      expect(describeTransportPort(port)).toBeUndefined();
    }
  });

  it.each([
    ['onSocketNT', 'on-socket-nt'],
    ['_destroy', 'on-socket-destroy'],
    ['Socket.socketOnEnd', 'socket-end'],
    ['TLSSocket.socketCloseListener', 'socket-close'],
    ['Socket.socketErrorListener [as onerror]', 'socket-error'],
  ])('reduces the first internal HTTP frame %s to its fixed tag', (frameName, expected) => {
    const error = new Error('fixture-message-secret');
    error.stack = `Error: fixture-message-secret\n    at ${frameName} (node:_http_client:988:15)\n    at socketCloseListener (node:_http_client:521:9)`;
    expect(describeHttpErrorFrame(error)).toBe(expected);
  });

  it('stops at an unknown first HTTP frame and ignores error text and external frames', () => {
    expect(
      describeHttpErrorFrame({
        stack:
          'Error: onSocketNT (node:_http_client:988:15)\n    at unknown (node:_http_client:1:1)\n    at onSocketNT (node:_http_client:988:15)',
      }),
    ).toBe('other');
    expect(
      describeHttpErrorFrame({
        stack:
          'Error: fixture-message-secret\n    at onSocketNT (/fixture-secret:988:15)\n    at socketOnEnd (node:_http_client:1:1)',
      }),
    ).toBe('socket-end');
    expect(
      describeHttpErrorFrame({
        stack:
          'Error: fixture-message-secret\n    at node:_http_client:1:1\n    at onSocketNT (node:_http_client:988:15)',
      }),
    ).toBe('other');
    expect(describeHttpErrorFrame(new Error('onSocketNT fixture-message-secret'))).toBe('other');
    expect(
      describeHttpErrorFrame({
        get stack() {
          throw new Error('fixture-getter-secret');
        },
      }),
    ).toBe('other');
  });
});
