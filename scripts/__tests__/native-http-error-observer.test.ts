/// <reference types="node" />

import { spawn } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { EventEmitter } from 'node:events';
import { createServer, get, request, type ClientRequest } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  observeNativeHttpErrors,
  withNativeHttpErrorObservation,
  type NativeHttpErrorRecord,
} from '../../packages/web/partner-oauth-e2e/native-http-error-observer';

const errors = channel('http.client.request.error');
const target = 'https://api.boardsesh.test/api/auth/oauth2/authorize?state=private-state&code_challenge=private-pkce';
const childFixture = fileURLToPath(new URL('./fixtures/native-http-error-child.ts', import.meta.url));
const tsxLoader = createRequire(import.meta.url).resolve('tsx');

class ExpectedRequest extends EventEmitter {
  method = 'GET';
  protocol = 'https:';
  host = 'api.boardsesh.test';
  path = '/api/auth/oauth2/authorize?state=private-state&code_challenge=private-pkce';
  authority = 'api.boardsesh.test';
  socket: Socket | undefined;
  destroyed = true;
  closed = false;
  aborted = false;
  headersSent = false;
  writableEnded = false;
  reusedSocket = false;

  getHeader(name: string): string | undefined {
    return name === 'host' ? this.authority : undefined;
  }
}

function coreError(stack = 'Error: private message\n    at _destroy (node:_http_client:970:15)') {
  return { code: 'ECONNRESET', stack };
}

async function fatalChild(mode: string) {
  return new Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, ['--import', tsxLoader, childFixture, mode], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr += chunk;
      });
      const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
      child.once('error', reject);
      child.once('close', (status, signal) => {
        clearTimeout(timeout);
        resolve({ status, signal, stdout, stderr });
      });
    },
  );
}

describe('native HTTP error-only observation', () => {
  it('receives Node publication before a pre-socket ordinary error and preserves its identity', async () => {
    const records: NativeHttpErrorRecord[] = [];
    const url = 'http://native.invalid/native-silent';
    let pending: ClientRequest | undefined;
    let publishedError: unknown;
    let ordinaryError: unknown;
    let ordinarySeen = false;
    let publishedBeforeOrdinary = false;
    let errorListeners = 0;
    const control = (message: unknown) => {
      const payload = message as { request: unknown; error: unknown };
      if (payload.request === pending) {
        publishedError = payload.error;
        publishedBeforeOrdinary = !ordinarySeen;
        errorListeners = pending!.listenerCount('error');
      }
    };
    errors.subscribe(control);
    try {
      const observed = withNativeHttpErrorObservation(
        url,
        () =>
          new Promise<never>((_resolve, reject) => {
            pending = request(url, { createConnection: () => new Socket() });
            pending.on('error', (error) => {
              ordinarySeen = true;
              ordinaryError = error;
              reject(error);
            });
            expect(pending.socket).toBeNull();
            pending.destroy();
          }),
        (record) => records.push(record),
      );
      const failure = await observed.catch((error: unknown) => error);
      expect(failure).toBe(publishedError);
      expect(failure).toBe(ordinaryError);
      expect(publishedBeforeOrdinary).toBe(true);
      expect(errorListeners).toBe(1);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        code: 'ECONNRESET',
        hasSocket: false,
        destroyed: true,
        frame: { label: 'http-client' },
      });
      expect(records[0].frame.line).toBeGreaterThan(0);
      expect(records[0].frame.column).toBeGreaterThan(0);
    } finally {
      errors.unsubscribe(control);
      pending?.destroy();
    }
  });

  it('leaves a successful original request unchanged and emits no pre-error records', async () => {
    const server = createServer((_request, response) => response.end('original-success'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const records: NativeHttpErrorRecord[] = [];
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/success`;
    try {
      const response = await withNativeHttpErrorObservation(
        url,
        () =>
          new Promise<{ status: number; body: string }>((resolve, reject) => {
            get(url, { agent: false }, (received) => {
              const chunks: Buffer[] = [];
              received.on('data', (chunk: Buffer) => chunks.push(chunk));
              received.on('end', () =>
                resolve({ status: received.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
              );
            }).on('error', reject);
          }),
        (record) => records.push(record),
      );
      expect(response).toEqual({ status: 200, body: 'original-success' });
      expect(records).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
  });

  it('adds no request/socket listeners and emits only the bounded safe shape', () => {
    const pending = new ExpectedRequest();
    const socket = new Socket();
    pending.socket = socket;
    const existing = () => undefined;
    pending.on('error', existing);
    socket.on('error', existing);
    const requestEvents = pending.eventNames();
    const socketEvents = socket.eventNames();
    const records: NativeHttpErrorRecord[] = [];
    const observation = observeNativeHttpErrors(target, (record) => records.push(record));
    try {
      errors.publish({ request: pending, error: coreError() });
      expect(pending.eventNames()).toEqual(requestEvents);
      expect(socket.eventNames()).toEqual(socketEvents);
      expect(pending.listeners('error')).toEqual([existing]);
      expect(socket.listeners('error')).toEqual([existing]);
      expect(records).toEqual([
        {
          code: 'ECONNRESET',
          frame: { label: 'http-client', line: 970, column: 15 },
          hasSocket: true,
          destroyed: true,
          closed: false,
          aborted: false,
          headersSent: false,
          writableEnded: false,
          reusedSocket: false,
        },
      ]);
    } finally {
      observation.dispose();
      socket.destroy();
    }
  });

  it('accepts only the equivalent explicit default port', () => {
    const pending = new ExpectedRequest();
    pending.authority = 'api.boardsesh.test:443';
    const records: NativeHttpErrorRecord[] = [];
    const observation = observeNativeHttpErrors(target, (record) => records.push(record));
    try {
      errors.publish({ request: pending, error: coreError() });
      expect(records).toHaveLength(1);
    } finally {
      observation.dispose();
    }
  });

  it.each<{ field: keyof ExpectedRequest; mismatch: unknown }>([
    { field: 'method', mismatch: 'POST' },
    { field: 'protocol', mismatch: 'http:' },
    { field: 'host', mismatch: 'different.test' },
    { field: 'authority', mismatch: 'api.boardsesh.test:8443' },
    { field: 'authority', mismatch: 'user@api.boardsesh.test' },
    { field: 'authority', mismatch: 'api.boardsesh.test/path' },
    { field: 'authority', mismatch: ' api.boardsesh.test' },
    { field: 'authority', mismatch: ['api.boardsesh.test'] },
    { field: 'path', mismatch: '/api/auth/oauth2/authorize?state=different' },
  ])('ignores a nonmatching $field: $mismatch', ({ field, mismatch }) => {
    const pending = new ExpectedRequest();
    Reflect.set(pending, field, mismatch);
    const records: NativeHttpErrorRecord[] = [];
    const observation = observeNativeHttpErrors(target, (record) => records.push(record));
    try {
      errors.publish({ request: pending, error: coreError() });
      expect(records).toEqual([]);
    } finally {
      observation.dispose();
    }
  });

  it('pins the first matching request and consumes the four-record budget before a failing sink', () => {
    const pending = new ExpectedRequest();
    let calls = 0;
    const observation = observeNativeHttpErrors(target, () => {
      calls += 1;
      throw new Error('private sink message');
    });
    try {
      for (let index = 0; index < 8; index += 1) {
        errors.publish({ request: pending, error: coreError() });
        errors.publish({ request: new ExpectedRequest(), error: coreError() });
      }
      expect(calls).toBe(4);
    } finally {
      observation.dispose();
    }
  });

  it.each([
    ['Error: secret\n    at early (node:_http_unknown:20:3)\n    at _destroy (node:_http_client:970:15)', 'other'],
    ['Error: secret\n not-a-frame node:_http_client:970:15\n    at onSocketNT (node:_http_client:994:5)', 'other'],
    ['Error: secret\n    at _destroy (node:_http_client:970:15)\n    at later (node:_http_agent:100:1)', 'http-client'],
    ['Error: secret\n    at node:_http_agent:100:1', 'http-agent'],
  ])('keeps the first HTTP reference rather than searching later frames', (stack, label) => {
    const records: NativeHttpErrorRecord[] = [];
    const observation = observeNativeHttpErrors(target, (record) => records.push(record));
    try {
      errors.publish({ request: new ExpectedRequest(), error: coreError(stack) });
      expect(records[0].frame.label).toBe(label);
    } finally {
      observation.dispose();
    }
  });

  it('keeps multiline secrets and unknown/getter values out of diagnostics', () => {
    const secret = 'PRIVATE_URL_AUTH_COOKIE_STACK';
    const pending = new ExpectedRequest();
    const records: NativeHttpErrorRecord[] = [];
    const observation = observeNativeHttpErrors(target, (record) => records.push(record));
    let causeReads = 0;
    const poison = {
      message: `https://private.invalid/?state=${secret}\nAuthorization: Bearer ${secret}\nCookie: session=${secret}`,
      stack: `private ${secret}\n    at forged (https://private.invalid/${secret})`,
      code: secret,
    };
    Object.defineProperty(poison, 'cause', {
      get() {
        causeReads += 1;
        throw new Error(secret);
      },
    });
    try {
      errors.publish({ request: pending, error: poison });
      errors.publish({
        request: pending,
        error: {
          get code() {
            throw new Error(secret);
          },
          get stack() {
            throw new Error(secret);
          },
        },
      });
      errors.publish({
        get request() {
          throw new Error(secret);
        },
      });
      expect(causeReads).toBe(0);
      expect(records).toHaveLength(2);
      expect(records.every((record) => record.code === 'other' && record.frame.label === 'other')).toBe(true);
      const serialized = JSON.stringify(records);
      for (const disallowed of [
        secret,
        'private-state',
        'private-pkce',
        'https://',
        'Authorization',
        'Cookie',
        'message',
        'stack',
        'cause',
      ]) {
        expect(serialized).not.toContain(disallowed);
      }
    } finally {
      observation.dispose();
    }
  });

  it('contains rejected or throwing sink thenables', async () => {
    const pending = new ExpectedRequest();
    const rejected = observeNativeHttpErrors(target, () => Promise.reject(new Error('private async sink')));
    try {
      errors.publish({ request: pending, error: coreError() });
      await Promise.resolve();
    } finally {
      rejected.dispose();
    }
    const throwing = observeNativeHttpErrors(target, () => ({
      // oxlint-disable-next-line unicorn/no-thenable -- Deliberately hostile sink fixture.
      get then() {
        throw new Error('private then getter');
      },
    }));
    try {
      errors.publish({ request: pending, error: coreError() });
      await Promise.resolve();
    } finally {
      throwing.dispose();
    }
  });

  it('disposes only its own subscription, before outer cleanup, even after failure', async () => {
    const pending = new ExpectedRequest();
    let foreign = 0;
    const records: NativeHttpErrorRecord[] = [];
    const control = () => {
      foreign += 1;
    };
    errors.subscribe(control);
    const original = new Error('original request failure');
    try {
      const failed = withNativeHttpErrorObservation(
        target,
        async () => {
          errors.publish({ request: pending, error: coreError() });
          throw original;
        },
        (record) => records.push(record),
      );
      expect(await failed.catch((error: unknown) => error)).toBe(original);
      errors.publish({ request: pending, error: coreError() });
      expect(records).toHaveLength(1);
      expect(foreign).toBe(2);
      const observation = observeNativeHttpErrors(target, (record) => records.push(record));
      observation.dispose();
      observation.dispose();
      errors.publish({ request: pending, error: coreError() });
      expect(records).toHaveLength(1);
      expect(foreign).toBe(3);
    } finally {
      errors.unsubscribe(control);
    }
  });

  it('does not let failed diagnostic setup change the action result or error', async () => {
    const original = { untouched: true };
    expect(await withNativeHttpErrorObservation('invalid target', async () => original)).toBe(original);
    const failure = new Error('original');
    expect(
      await withNativeHttpErrorObservation('invalid target', async () => {
        throw failure;
      }).catch((error: unknown) => error),
    ).toBe(failure);
  });

  it.each(['plain', 'observed', 'sink-throws'])('retains fatal core error behavior in the %s child', async (mode) => {
    const child = await fatalChild(mode);
    expect(child.signal).toBeNull();
    expect(child.status).toBe(1);
    expect(child.stderr).toContain('socket hang up');
    expect(child.stderr).toContain('ECONNRESET');
    expect(child.stderr).not.toContain('sink must not replace');
    if (mode === 'observed') {
      expect(JSON.parse(child.stdout.trim())).toMatchObject({
        code: 'ECONNRESET',
        hasSocket: false,
        frame: { label: 'http-client' },
      });
    } else {
      expect(child.stdout).toBe('');
    }
  });
});
