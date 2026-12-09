import { createHash } from 'node:crypto';
import { errorMonitor, once } from 'node:events';
import {
  createServer as createHttpServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest, type Server as HttpsServer } from 'node:https';
import { connect, type AddressInfo, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import type { ProfileRequestMetadata } from '../e2e/browser-session/owned-profile-identity';
import type { ProfileResponseLease } from '../e2e/browser-session/owned-profile-holds';

/**
 * A stand-in for Cloudflare and Railway in front of www and the backend.
 *
 * The www consent page calls https://api.boardsesh.com and requires the exact
 * origin https://www.boardsesh.com, and the session cookie it relies on is set
 * for `.boardsesh.com`. Those are production names on port 443, so the browser
 * has to believe it is talking to them. It does, through a local HTTP proxy that
 * tunnels only those hosts into a TLS server with a self-signed certificate.
 * Every other host is refused, so nothing in the test can reach the real sites.
 *
 * Like the real edge, it terminates TLS, overwrites any forwarding header the
 * client sent, and appends the client's address as `X-Forwarded-For`, which the
 * backend trusts from a private peer.
 */

/** Documentation addresses (RFC 5737), never routed: one for the climber's browser, one for the app's server. */
export const BROWSER_CLIENT_ADDRESS = '198.51.100.7';
export const APP_SERVER_CLIENT_ADDRESS = '203.0.113.9';

/** Private harness tag; never forwarded to an application or reflected in a response. */
export const OWNED_CONTROLLER_HOLD_HEADER = 'x-boardsesh-e2e-owned-controller-hold';

export type EdgeOwnedResponseFailure =
  | 'request-aborted'
  | 'response-closed'
  | 'response-error'
  | 'upstream-error'
  | 'upstream-response-error';

export type EdgeOwnedRequestReservation =
  | { accepted: false }
  | {
      accepted: true;
      response: {
        answered(status: number): Promise<void>;
        failed(failure: EdgeOwnedResponseFailure): void;
        finished(): void;
      };
    };

/** Hop-by-hop and forwarding headers the edge never passes on as the client sent them. */
const DROPPED_REQUEST_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'cf-connecting-ip',
]);
const DROPPED_RESPONSE_HEADERS = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'trailer']);

export interface EdgeOptions {
  key: Buffer;
  cert: Buffer;
  /** Host name to the local port that serves it. */
  upstreams: Record<string, number>;
  /**
   * Path prefixes refused per host. The pages believe they are on production,
   * so the browser's Sentry reports through www's `/monitoring` tunnel, and the
   * local server would forward that to the real Sentry project. The edge stops it.
   */
  refusedPathPrefixes?: Record<string, readonly string[]>;
  /**
   * Called once for every response the edge relays to a browser or a server-side
   * caller, with what each Set-Cookie header says and never what it holds.
   * Observation only: nothing it does changes the response.
   */
  onResponse?: (observation: EdgeResponseObservation) => void;
  /** Optional fixture diagnostics. Values are reduced to fixed labels before observation. */
  onTransport?: (observation: EdgeTransportObservation) => void;
  /**
   * Asked once for every response, after the upstream server answered and
   * before a byte of it goes to the client. A promise holds the response
   * (status, headers, Set-Cookie and body) until it settles, as a slow network
   * would; undefined passes it on at once. The browser-session cookie-order
   * spec uses it to deliver a login's reply after a later one.
   */
  holdResponse?: (request: EdgeRequestObservation) => Promise<void> | undefined;
  /** Reserves a tagged request on arrival, before any upstream request exists. */
  reserveOwnedRequest?: (
    request: EdgeRequestObservation,
    tag: string | string[] | undefined,
  ) => EdgeOwnedRequestReservation | undefined;
  /** Observation-only selector. Requests keep their original transport and headers. */
  reserveOwnedProfileRequest?: (request: ProfileRequestMetadata) => ProfileResponseLease | undefined;
}

/** What the edge knows of a request when its response comes back. */
export interface EdgeRequestObservation {
  host: string;
  method: string;
  /** The path without its query string. */
  path: string;
}

const TRANSPORT_PATHS = [
  '/api/auth/oauth2/authorize',
  '/api/auth/oauth2/consent',
  '/api/auth/oauth2/token',
  '/v1/me',
] as const;
const TRANSPORT_METHODS = ['CONNECT', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const TRANSPORT_ERROR_CODES = [
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'ERR_STREAM_DESTROYED',
  // Node's handshake timeout and OpenSSL's fixed protocol/certificate alert codes.
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA',
  'ERR_SSL_SSLV3_ALERT_BAD_CERTIFICATE',
  'ERR_SSL_WRONG_VERSION_NUMBER',
] as const;

export interface EdgeTransportObservation {
  event:
    | 'connect-received'
    | 'connect-refused'
    | 'tunnel-connected'
    | 'client-error'
    | 'tunnel-error'
    | 'tls-tcp-connected'
    | 'tls-tcp-closed'
    | 'tls-secure'
    | 'tls-client-error'
    | 'http-received'
    | 'http-refused'
    | 'upstream-response'
    | 'upstream-error';
  listener?: 'browser' | 'app';
  host?: 'www' | 'api' | 'ws' | 'other';
  method?: (typeof TRANSPORT_METHODS)[number] | 'other';
  path?: (typeof TRANSPORT_PATHS)[number] | 'other';
  status?: number;
  errorCode?: (typeof TRANSPORT_ERROR_CODES)[number] | 'other';
  hadError?: boolean;
  /** Numeric loopback ports join the client, CONNECT tunnel and TLS listener. */
  clientPort?: number;
  tunnelPort?: number;
  remotePort?: number;
}

export function describeTransportPort(port: unknown): number | undefined {
  if (typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535) {
    return port;
  }
  return undefined;
}

function transportRequest(hostname: string, method: string | undefined, url?: string) {
  const host = (['www', 'api', 'ws'] as const).find(
    (candidate) => hostname === `${candidate}.boardsesh.com` || hostname === `${candidate}.boardsesh.test`,
  );
  const pathname = (url ?? '').split('?')[0];
  return {
    host: host ?? 'other',
    method: TRANSPORT_METHODS.find((candidate) => candidate === method) ?? 'other',
    path: TRANSPORT_PATHS.find((candidate) => candidate === pathname) ?? 'other',
  } satisfies Pick<EdgeTransportObservation, 'host' | 'method' | 'path'>;
}

export function describeTransportError(error: unknown): EdgeTransportObservation['errorCode'] {
  try {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const code = error.code;
      return TRANSPORT_ERROR_CODES.find((candidate) => candidate === code) ?? 'other';
    }
  } catch {
    // Inspecting an unusual error object is diagnostics, never a transport action.
  }
  return 'other';
}

function observeTransport(options: EdgeOptions, observation: EdgeTransportObservation) {
  try {
    options.onTransport?.(observation);
  } catch {
    // A new diagnostics sink must never change existing transport/error handling.
  }
}

/** One Set-Cookie header, as names and attributes only. The value never leaves this file. */
export interface EdgeSetCookie {
  name: string;
  /** The attributes in the order sent, e.g. `Domain=.boardsesh.test`, `Secure`, `Max-Age=0`. */
  attributes: string[];
  /** True when the header deletes the cookie: an empty value, `Max-Age` of 0 or less, or an `Expires` in the past. */
  clears: boolean;
  /**
   * The first 16 hex characters of the value's SHA-256, so a spec can tell two
   * writes of one value from two different values without seeing either.
   * Empty for a clear.
   */
  valueDigest: string;
}

export interface EdgeResponseObservation {
  host: string;
  method: string;
  /** The path without its query string, which can carry tokens. */
  path: string;
  status: number;
  setCookies: EdgeSetCookie[];
}

/** Reduces a raw Set-Cookie header to its name and attributes. Exported for the harness's own test. */
export function describeSetCookie(header: string): EdgeSetCookie {
  const [pair = '', ...attributeParts] = header.split(';');
  const separator = pair.indexOf('=');
  const name = (separator === -1 ? '' : pair.slice(0, separator)).trim();
  const value = separator === -1 ? '' : pair.slice(separator + 1).trim();
  const attributes = attributeParts.map((part) => part.trim()).filter((part) => part.length > 0);
  const lookup = (attributeName: string): string | undefined =>
    attributes
      .find((attribute) => attribute.toLowerCase().startsWith(`${attributeName}=`))
      ?.slice(attributeName.length + 1);
  const maxAge = lookup('max-age');
  const expires = lookup('expires');
  const clears =
    value === '' ||
    (maxAge !== undefined && Number(maxAge) <= 0) ||
    (expires !== undefined && Date.parse(expires) < Date.now());
  const valueDigest = value === '' ? '' : createHash('sha256').update(value).digest('hex').slice(0, 16);
  return { name, attributes, clears, valueDigest };
}

export interface Edge {
  /** The browser's proxy, `http://127.0.0.1:<port>`. */
  proxyServer: string;
  /** The TLS port a server-side caller connects to directly. */
  appPort: number;
  close(): Promise<void>;
}

function hostnameOf(hostHeader: string | undefined): string {
  return (hostHeader ?? '').trim().toLowerCase().replace(/:443$/, '');
}

function forwardedHeaders(
  headers: IncomingHttpHeaders,
  hostname: string,
  clientAddress: string,
  keep: ReadonlySet<string> = new Set(),
): OutgoingHttpHeaders {
  const forwarded: OutgoingHttpHeaders = {};
  for (const [name, headerValue] of Object.entries(headers)) {
    if (headerValue === undefined) {
      continue;
    }
    if (DROPPED_REQUEST_HEADERS.has(name) && !keep.has(name)) {
      continue;
    }
    forwarded[name] = headerValue;
  }
  forwarded['x-forwarded-for'] = clientAddress;
  forwarded['x-forwarded-proto'] = 'https';
  forwarded['x-forwarded-host'] = hostname;
  return forwarded;
}

function tlsServer(options: EdgeOptions, clientAddress: string, sockets: Set<Socket>): HttpsServer {
  const server = createHttpsServer({ key: options.key, cert: options.cert }, (incoming, outgoing) =>
    forward(options, clientAddress, incoming, outgoing),
  );
  const listener = clientAddress === BROWSER_CLIENT_ADDRESS ? 'browser' : 'app';
  if (options.onTransport) {
    server.on('secureConnection', (socket) => {
      observeTransport(options, {
        event: 'tls-secure',
        listener,
        remotePort: describeTransportPort(socket.remotePort),
      });
    });
    // Append after HTTPS's built-in tlsClientError handler. Its clientError
    // refusal/destroy action remains in charge; this observer never handles it.
    server.on('tlsClientError', (error, socket) => {
      observeTransport(options, {
        event: 'tls-client-error',
        listener,
        remotePort: describeTransportPort(socket.remotePort),
        errorCode: describeTransportError(error),
      });
    });
  }
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    // Capture before close/destroy clears the socket's address getters.
    const remotePort = describeTransportPort(socket.remotePort);
    observeTransport(options, { event: 'tls-tcp-connected', listener, remotePort });
    socket.on('close', (hadError) => {
      observeTransport(options, { event: 'tls-tcp-closed', listener, remotePort, hadError });
      sockets.delete(socket);
    });
  });
  // Node closes an idle keep-alive connection after 5 s by default, and a browser that reuses it in
  // that instant sees a network error (WebKit: "internal error"), which the specs then read as an
  // app that never loads. Keep idle connections far longer than any spec waits between requests.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  // Next's dev server keeps a WebSocket open for hot reload; pass upgrades straight through.
  server.on('upgrade', (incoming: IncomingMessage, clientSocket: Duplex, head: Buffer) => {
    delete incoming.headers[OWNED_CONTROLLER_HOLD_HEADER];
    const hostname = hostnameOf(incoming.headers.host);
    const port = options.upstreams[hostname];
    if (!port) {
      clientSocket.destroy();
      return;
    }
    const upstream = connect(port, '127.0.0.1', () => {
      const headers = forwardedHeaders(incoming.headers, hostname, clientAddress, new Set(['connection', 'upgrade']));
      const lines = [`${incoming.method} ${incoming.url} HTTP/1.1`];
      for (const [name, headerValue] of Object.entries(headers)) {
        for (const single of Array.isArray(headerValue) ? headerValue : [headerValue]) {
          lines.push(`${name}: ${single}`);
        }
      }
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) {
        upstream.write(head);
      }
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    const destroyBoth = () => {
      upstream.destroy();
      clientSocket.destroy();
    };
    upstream.on('error', destroyBoth);
    clientSocket.on('error', destroyBoth);
  });
  return server;
}

function isRefused(options: EdgeOptions, hostname: string, url: string | undefined): boolean {
  const pathname = (url ?? '/').split('?')[0];
  return (options.refusedPathPrefixes?.[hostname] ?? []).some((prefix) => pathname.startsWith(prefix));
}

function forward(options: EdgeOptions, clientAddress: string, incoming: IncomingMessage, outgoing: ServerResponse) {
  const ownedTag = incoming.headers[OWNED_CONTROLLER_HOLD_HEADER];
  delete incoming.headers[OWNED_CONTROLLER_HOLD_HEADER];
  const hostname = hostnameOf(incoming.headers.host);
  const transport = {
    ...transportRequest(hostname, incoming.method, incoming.url),
    remotePort: describeTransportPort(incoming.socket.remotePort),
  };
  observeTransport(options, { event: 'http-received', ...transport });
  const port = options.upstreams[hostname];
  if (!port) {
    observeTransport(options, { event: 'http-refused', ...transport, status: 421 });
    outgoing.writeHead(421, { 'content-type': 'text/plain' });
    outgoing.end('This edge only serves the Boardsesh test hosts.');
    return;
  }
  if (isRefused(options, hostname, incoming.url)) {
    observeTransport(options, { event: 'http-refused', ...transport, status: 403 });
    incoming.resume();
    outgoing.writeHead(403, { 'content-type': 'text/plain' });
    outgoing.end('Refused by the test edge: this path would leave the machine.');
    return;
  }
  const observation = {
    host: hostname,
    method: incoming.method ?? 'GET',
    path: (incoming.url ?? '/').split('?')[0],
  };
  const reservation = options.reserveOwnedRequest?.(observation, ownedTag);
  if (ownedTag !== undefined && !reservation?.accepted) {
    incoming.resume();
    outgoing.writeHead(409, { 'content-type': 'text/plain' });
    outgoing.end('The owned test request was refused.');
    return;
  }
  const owned = reservation?.accepted ? reservation.response : undefined;
  const singleHeader = (name: string) => {
    const header = incoming.headers[name];
    return typeof header === 'string' ? header : undefined;
  };
  const profileOwned = options.reserveOwnedProfileRequest?.({
    method: incoming.method ?? 'GET',
    url: `https://${hostname}${incoming.url ?? '/'}`,
    origin: singleHeader('origin'),
    contentType: singleHeader('content-type'),
    authorization: singleHeader('authorization'),
    contentEncoding: singleHeader('content-encoding'),
  });
  if (owned) {
    incoming.once('aborted', () => owned.failed('request-aborted'));
    outgoing.once('finish', () => owned.finished());
    outgoing.once('close', () => {
      if (!outgoing.writableFinished) {
        owned.failed('response-closed');
      }
    });
    outgoing.once(errorMonitor, () => owned.failed('response-error'));
  }
  if (profileOwned) {
    profileOwned.started();
    // Tee original encoded upload bytes; never reconstruct/replay the request.
    // Install both upload and response ownership BEFORE constructing upstream.
    incoming.on('data', (chunk: Buffer) => profileOwned.requestBytes(chunk));
    incoming.once('end', () => profileOwned.requestEnded());
    incoming.once('aborted', () => profileOwned.failed('request-aborted'));
    incoming.once(errorMonitor, () => profileOwned.failed('request-aborted'));
    outgoing.once('finish', () => profileOwned.finished());
    outgoing.once('close', () => {
      profileOwned.closed('browser');
      if (!outgoing.writableFinished) {
        profileOwned.failed('response-closed');
      }
    });
    outgoing.once(errorMonitor, () => profileOwned.failed('response-error'));
  }
  const upstream = httpRequest(
    {
      host: '127.0.0.1',
      port,
      method: incoming.method,
      path: incoming.url,
      headers: forwardedHeaders(incoming.headers, hostname, clientAddress),
      agent: false,
    },
    (response) => {
      observeTransport(options, { event: 'upstream-response', ...transport, status: response.statusCode ?? 502 });
      if (profileOwned) {
        profileOwned.trackResponse(relayProfile(response, profileOwned));
      } else {
        void relay(response);
      }
    },
  );
  if (profileOwned) {
    const cancel = () => {
      upstream.destroy();
      outgoing.destroy();
    };
    profileOwned.signal.addEventListener('abort', cancel, { once: true });
    outgoing.once('close', () => profileOwned.signal.removeEventListener('abort', cancel));
    if (profileOwned.signal.aborted) {
      cancel();
    }
  }
  async function relayProfile(response: IncomingMessage, lease: ProfileResponseLease): Promise<void> {
    const chunks: Buffer[] = [];
    let streaming = false;
    let ended = false;
    let completion: Promise<boolean> | undefined;
    let finishRead: () => void = () => undefined;
    let failRead: (failure: Error) => void = () => undefined;
    const read = new Promise<void>((resolve, reject) => {
      finishRead = resolve;
      failRead = reject;
    });
    void read.catch(() => undefined);
    const onError = () => {
      lease.failed('upstream-response-error');
      failRead(new Error('Owned Profile upstream body did not complete.'));
    };
    const onClose = () => {
      if (!ended) {
        onError();
      }
    };
    const onEnd = () => {
      ended = true;
      completion = lease.completed(response.statusCode ?? 502);
      void completion.catch(() => undefined);
      finishRead();
    };
    const onData = (chunk: Buffer) => {
      const bytes = Buffer.from(chunk);
      if (!lease.acceptBytes(bytes.length)) {
        failRead(new Error('Owned Profile response exceeded its byte bound.'));
        response.destroy();
        outgoing.destroy();
        return;
      }
      if (!streaming) {
        chunks.push(bytes);
      }
    };
    const writeHeaders = () => {
      const headers: OutgoingHttpHeaders = {};
      for (const [name, header] of Object.entries(response.headers)) {
        if (header !== undefined && !DROPPED_RESPONSE_HEADERS.has(name)) {
          headers[name] = header;
        }
      }
      outgoing.writeHead(response.statusCode ?? 502, headers);
      options.onResponse?.({
        ...observation,
        status: response.statusCode ?? 502,
        setCookies: (response.headers['set-cookie'] ?? []).map(describeSetCookie),
      });
    };
    // Own errors/END/caps and consume immediately, concurrently with upload hashing.
    response.once('error', onError);
    response.once('close', onClose);
    response.once('end', onEnd);
    response.on('data', onData);
    try {
      const classification = await lease.classification();
      if (classification === 'failed') {
        response.destroy();
        outgoing.destroy();
        await Promise.allSettled([read]);
        if (completion) {
          await Promise.allSettled([completion]);
        }
        return;
      }
      if (classification === 'outside') {
        // Emit the exact buffered prefix once; later original bytes stay capped.
        streaming = true;
        response.pause();
        writeHeaders();
        const prefix = Buffer.concat(chunks);
        chunks.length = 0;
        if (ended) {
          outgoing.end(prefix);
        } else {
          if (prefix.length > 0) {
            outgoing.write(prefix);
          }
          // Native pipe respects a prefix write's writableNeedDrain state.
          response.pipe(outgoing);
        }
        await read;
        if (completion) {
          await completion;
        }
        return;
      }
      await read;
      if (!response.complete) {
        onError();
        outgoing.destroy();
        return;
      }
      // Members retain complete-body/header/cookie emission gating.
      if (!completion || !(await completion) || outgoing.destroyed) {
        return;
      }
      writeHeaders();
      outgoing.end(Buffer.concat(chunks));
    } catch {
      lease.failed('upstream-response-error');
      response.destroy();
      outgoing.destroy();
      await Promise.allSettled([read]);
      if (completion) {
        await Promise.allSettled([completion]);
      }
    } finally {
      response.off('data', onData);
      response.off('end', onEnd);
      response.off('close', onClose);
      response.off('error', onError);
    }
  }
  async function relay(response: IncomingMessage) {
    response.once(errorMonitor, () => owned?.failed('upstream-response-error'));
    const ownedGate = owned?.answered(response.statusCode ?? 502);
    if (ownedGate) {
      await ownedGate;
    }
    const held = options.holdResponse?.(observation);
    if (held) {
      await held;
    }
    const headers: OutgoingHttpHeaders = {};
    for (const [name, headerValue] of Object.entries(response.headers)) {
      if (headerValue !== undefined && !DROPPED_RESPONSE_HEADERS.has(name)) {
        headers[name] = headerValue;
      }
    }
    outgoing.writeHead(response.statusCode ?? 502, headers);
    options.onResponse?.({
      host: hostname,
      method: incoming.method ?? 'GET',
      path: (incoming.url ?? '/').split('?')[0],
      status: response.statusCode ?? 502,
      setCookies: (response.headers['set-cookie'] ?? []).map(describeSetCookie),
    });
    response.pipe(outgoing);
  }
  upstream.on('error', (error) => {
    observeTransport(options, { event: 'upstream-error', ...transport, errorCode: describeTransportError(error) });
    owned?.failed('upstream-error');
    if (profileOwned) {
      profileOwned.failed('upstream-error');
      outgoing.destroy();
      return;
    }
    if (!outgoing.headersSent) {
      outgoing.writeHead(502, { 'content-type': 'text/plain' });
    }
    outgoing.end('The upstream server did not answer.');
  });
  incoming.pipe(upstream);
  if (profileOwned) {
    // pipe's earlier close listener unpipes and pauses the original upload.
    // Drain AFTER that listener so its remaining bytes can finish the fingerprint.
    upstream.once('close', () => {
      if (!incoming.readableEnded && !incoming.destroyed) {
        incoming.resume();
      }
      profileOwned.closed('upstream');
    });
  }
}

async function listen(server: HttpsServer | ReturnType<typeof createHttpServer>): Promise<number> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

export async function startEdge(options: EdgeOptions): Promise<Edge> {
  const sockets = new Set<Socket>();
  const browserTls = tlsServer(options, BROWSER_CLIENT_ADDRESS, sockets);
  const appTls = tlsServer(options, APP_SERVER_CLIENT_ADDRESS, sockets);
  const browserTlsPort = await listen(browserTls);
  const appPort = await listen(appTls);

  // Plain HTTP through the proxy is refused: every Boardsesh host is HTTPS only.
  const proxy = createHttpServer((_request, response) => {
    response.writeHead(403, { 'content-type': 'text/plain' });
    response.end('This proxy only tunnels HTTPS to the Boardsesh test hosts.');
  });
  proxy.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  proxy.on('connect', (request: IncomingMessage, clientSocket: Duplex, head: Buffer) => {
    const clientPort = describeTransportPort(request.socket.remotePort);
    // CONNECT removes Node's HTTP error listener before handing us the socket.
    clientSocket.on('error', (error) => {
      observeTransport(options, { event: 'client-error', clientPort, errorCode: describeTransportError(error) });
      clientSocket.destroy();
    });
    const [hostname, port] = (request.url ?? '').toLowerCase().split(':');
    const transport = { ...transportRequest(hostname, 'CONNECT'), clientPort };
    observeTransport(options, { event: 'connect-received', ...transport });
    if (port !== '443' || !(hostname in options.upstreams)) {
      observeTransport(options, { event: 'connect-refused', ...transport, status: 403 });
      clientSocket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const tunnel = connect(browserTlsPort, '127.0.0.1', () => {
      observeTransport(options, {
        event: 'tunnel-connected',
        ...transport,
        tunnelPort: describeTransportPort(tunnel.localPort),
      });
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) {
        tunnel.write(head);
      }
      tunnel.pipe(clientSocket);
      clientSocket.pipe(tunnel);
    });
    const destroyBoth = () => {
      tunnel.destroy();
      clientSocket.destroy();
    };
    tunnel.on('error', (error) => {
      observeTransport(options, { event: 'tunnel-error', ...transport, errorCode: describeTransportError(error) });
      destroyBoth();
    });
    clientSocket.on('error', destroyBoth);
  });
  const proxyPort = await listen(proxy);

  return {
    proxyServer: `http://127.0.0.1:${proxyPort}`,
    appPort,
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      await Promise.all(
        [browserTls, appTls, proxy].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
      );
    },
  };
}

export interface EdgeFetchOptions {
  method?: string;
  headers?: Record<string, string> | Headers;
  body?: string | URLSearchParams | null;
}

/**
 * The partner app's server calling https://api.boardsesh.com: a real TLS
 * connection to the edge, with the edge's certificate as its only trust anchor.
 * Shaped to be oauth4webapi's `customFetch`.
 */
export function edgeFetch(appPort: number, certificatePem: string, allowedHosts: readonly string[]) {
  return (url: string | URL, options: EdgeFetchOptions = {}): Promise<Response> =>
    new Promise((resolve, reject) => {
      const target = new URL(url);
      if (target.protocol !== 'https:' || !allowedHosts.includes(target.hostname)) {
        reject(new Error(`The app only talks to Boardsesh; refused ${target.origin}`));
        return;
      }
      const headers = new Headers(options.headers);
      const body = options.body === undefined || options.body === null ? undefined : String(options.body);
      if (body !== undefined) {
        headers.set('content-length', String(Buffer.byteLength(body)));
      }
      headers.set('host', target.host);
      const outgoing = httpsRequest(
        {
          host: '127.0.0.1',
          port: appPort,
          servername: target.hostname,
          ca: certificatePem,
          method: options.method ?? 'GET',
          path: `${target.pathname}${target.search}`,
          headers: Object.fromEntries(headers.entries()),
          agent: false,
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('error', reject);
          incoming.on('end', () => {
            const responseHeaders = new Headers();
            for (const [name, headerValue] of Object.entries(incoming.headers)) {
              if (headerValue === undefined) {
                continue;
              }
              for (const single of Array.isArray(headerValue) ? headerValue : [headerValue]) {
                responseHeaders.append(name, single);
              }
            }
            const status = incoming.statusCode ?? 0;
            const bodyless = status === 204 || status === 304;
            resolve(new Response(bodyless ? null : Buffer.concat(chunks), { status, headers: responseHeaders }));
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.end(body);
    });
}
