import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect, Socket, type AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type NativePeerMode = 'http' | 'pending-connect' | 'pending-tls';

interface CertificateChild {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  errors: number;
  bytes: number;
  overflow: boolean;
  timedOut: boolean;
  unexpectedOutput: boolean;
  exited: boolean;
  closed: boolean;
}

async function certificate(directory: string) {
  const record: CertificateChild = {
    exitCode: null,
    signal: null,
    errors: 0,
    bytes: 0,
    overflow: false,
    timedOut: false,
    unexpectedOutput: false,
    exited: false,
    closed: false,
  };
  const child = spawn(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=api.boardsesh.com',
      '-addext',
      'subjectAltName=DNS:api.boardsesh.com,IP:127.0.0.1',
      '-keyout',
      join(directory, 'key.pem'),
      '-out',
      join(directory, 'cert.pem'),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.on('error', () => {
    record.errors += 1;
  });
  child.once('exit', () => {
    record.exited = true;
  });
  for (const [index, output] of [child.stdout, child.stderr].entries()) {
    output.on('error', () => {
      record.errors += 1;
    });
    output.on('data', (chunk: Buffer) => {
      record.bytes += chunk.length;
      record.unexpectedOutput ||=
        index === 0 ? chunk.length > 0 : !chunk.every((byte) => [46, 43, 42, 45, 13, 10].includes(byte));
      record.overflow ||= record.bytes > 32768;
      if (record.overflow || record.unexpectedOutput) {
        child.kill('SIGKILL');
      }
    });
  }
  const watchdog = setTimeout(() => {
    record.timedOut = true;
    child.kill('SIGKILL');
  }, 5000);
  await new Promise<void>((complete) => {
    child.once('close', (exitCode, signal) => {
      record.exitCode = exitCode;
      record.signal = signal;
      record.closed = true;
      complete();
    });
  });
  clearTimeout(watchdog);
  if (
    record.exitCode !== 0 ||
    record.signal ||
    record.errors ||
    record.overflow ||
    record.timedOut ||
    record.unexpectedOutput ||
    !record.exited ||
    !record.closed
  ) {
    throw new Error('The owned synthetic certificate child failed.');
  }
  return { cert: readFileSync(join(directory, 'cert.pem')), key: readFileSync(join(directory, 'key.pem')), record };
}

export async function waitUntil(predicate: () => boolean, milliseconds = 1000) {
  const expiresAt = performance.now() + milliseconds;
  while (!predicate()) {
    if (performance.now() >= expiresAt) {
      throw new Error('The owned loopback condition did not settle in time.');
    }
    await new Promise<void>((complete) => setTimeout(complete, 5));
  }
}

/** Synthetic loopback-only peers; this never starts the application or a browser. */
export async function createNativePeer(
  handle: (request: IncomingMessage, response: ServerResponse) => void,
  mode: NativePeerMode = 'http',
) {
  const root = resolve('.boardsesh/tmp/7917-native-port');
  mkdirSync(root, { recursive: true });
  const scratch = mkdtempSync(join(root, 'fixture-'));
  const sockets = new Set<Socket>();
  const closed: Promise<void>[] = [];
  const proxyPeers: { socket: Socket; ended: boolean; closed: boolean }[] = [];
  const requests: IncomingMessage[] = [];
  let connects = 0;
  let errors = 0;
  let closePromise: Promise<void> | undefined;
  const own = (socket: Socket) => {
    if (sockets.has(socket)) {
      return socket;
    }
    sockets.add(socket);
    socket.on('error', () => undefined);
    closed.push(
      new Promise<void>((complete) => {
        socket.once('close', () => {
          sockets.delete(socket);
          complete();
        });
      }),
    );
    return socket;
  };
  const credentials = await certificate(scratch).catch((error: unknown) => {
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  });
  const secure = createHttpsServer(credentials, (request, response) => {
    requests.push(request);
    response.on('error', () => undefined);
    handle(request, response);
  });
  const proxy = createHttpServer((_request, response) => {
    response.writeHead(403);
    response.end();
  });
  for (const server of [secure, proxy]) {
    server.on('connection', own);
    server.on('error', () => {
      errors += 1;
    });
  }
  const close = () => {
    if (!closePromise) {
      closePromise = (async () => {
        const failures: unknown[] = [];
        for (const socket of sockets) {
          try {
            socket.destroy();
          } catch (error) {
            failures.push(error);
          }
        }
        await Promise.all(
          [secure, proxy].map(
            (server) =>
              new Promise<void>((complete) => {
                if (!server.listening) {
                  complete();
                  return;
                }
                server.close((error) => {
                  if (error) {
                    failures.push(error);
                  }
                  complete();
                });
              }),
          ),
        );
        await Promise.all(closed);
        if (sockets.size || failures.length || errors) {
          throw new AggregateError(failures, 'The owned synthetic peer did not close cleanly.');
        }
        rmSync(scratch, { recursive: true, force: true });
      })();
    }
    return closePromise;
  };
  try {
    secure.listen(0, '127.0.0.1');
    await once(secure, 'listening');
    const tlsPort = (secure.address() as AddressInfo).port;
    proxy.on('connect', (request, client, head) => {
      if (!(client instanceof Socket)) {
        errors += 1;
        client.destroy();
        return;
      }
      own(client);
      connects += 1;
      const peer = { socket: client, ended: false, closed: false };
      proxyPeers.push(peer);
      client.once('end', () => {
        peer.ended = true;
        if (mode !== 'http') {
          client.end();
        }
      });
      client.once('close', () => {
        peer.closed = true;
      });
      if (request.url !== 'api.boardsesh.com:443') {
        client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        return;
      }
      if (mode === 'pending-connect') {
        client.resume();
        return;
      }
      if (mode === 'pending-tls') {
        client.resume();
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        return;
      }
      const tunnel = own(
        connect(tlsPort, '127.0.0.1', () => {
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length) {
            tunnel.write(head);
          }
          client.pipe(tunnel);
          tunnel.pipe(client);
        }),
      );
      client.on('error', () => tunnel.destroy());
      tunnel.on('error', () => client.destroy());
    });
    proxy.listen(0, '127.0.0.1');
    await once(proxy, 'listening');
  } catch (error) {
    await close();
    throw error;
  }
  return {
    certificatePem: credentials.cert,
    proxyServer: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    requests,
    proxyPeers,
    get connects() {
      return connects;
    },
    close,
  };
}
