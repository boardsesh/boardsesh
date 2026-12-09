import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { errorMonitor, type EventEmitter } from 'node:events';
import { ClientRequest } from 'node:http';
import { Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import { describeTransportError, describeTransportPort } from './edge';

/** Resolve fixture SDK types from the web package that owns the dependency. */
export type PartnerPlaywright = typeof import('@playwright/test');

const AUTHORIZE_PATH = '/api/auth/oauth2/authorize';
const MAX_REQUESTS = 4;
const MAX_OBSERVATIONS = 64;

export interface NativeHttpObservation {
  operation: 'native-silent-authorize';
  browser: 'chromium' | 'webkit' | 'other';
  method: 'GET';
  path: typeof AUTHORIZE_PATH;
  event:
    | 'request-created'
    | 'request-start'
    | 'request-error'
    | 'proxy-socket'
    | 'request-socket'
    | 'socket-connected'
    | 'socket-secure'
    | 'socket-error'
    | 'socket-closed'
    | 'diagnostics-truncated'
    | 'operation-settled';
  requestId?: number;
  socket?: 'proxy' | 'tls';
  localPort?: number;
  remotePort?: number;
  hadError?: boolean;
  errorCode?: ReturnType<typeof describeTransportError>;
  stackCategory?: 'node-http' | 'node-tls' | 'proxy-agent' | 'other';
  /** First internal HTTP frame only; never a raw frame, line or error message. */
  httpFrame?: 'on-socket-nt' | 'on-socket-destroy' | 'socket-end' | 'socket-close' | 'socket-error' | 'other';
  requestDestroyed?: boolean;
  requestAborted?: boolean;
  hasAssignedSocket?: boolean;
  matchedRequests?: number;
  targetMatchesExpected?: boolean;
}

export function describeHttpErrorFrame(error: unknown): NativeHttpObservation['httpFrame'] {
  try {
    if (typeof error !== 'object' || error === null || !('stack' in error) || typeof error.stack !== 'string') {
      return 'other';
    }
    for (const frame of error.stack.split('\n')) {
      const internalHttp = /^\s*at (?:(.*?) \()?node:_http_client:\d+:\d+\)?\s*$/.exec(frame);
      if (!internalHttp) {
        continue;
      }
      // Stop at the FIRST frame in this module, including unknown functions.
      switch (internalHttp[1]?.split(' ')[0]?.split('.').at(-1)) {
        case 'onSocketNT':
          return 'on-socket-nt';
        case '_destroy':
          return 'on-socket-destroy';
        case 'socketOnEnd':
          return 'socket-end';
        case 'socketCloseListener':
          return 'socket-close';
        case 'socketErrorListener':
          return 'socket-error';
        default:
          return 'other';
      }
    }
  } catch {
    // Stack getters and formatting are diagnostics, never a request action.
  }
  return 'other';
}

function requestState(request: ClientRequest) {
  return {
    requestDestroyed: request.destroyed === true,
    requestAborted: request.aborted === true,
    hasAssignedSocket: request.socket !== null && request.socket !== undefined,
  };
}

function stackCategory(error: unknown): NativeHttpObservation['stackCategory'] {
  try {
    if (typeof error === 'object' && error !== null && 'stack' in error && typeof error.stack === 'string') {
      if (error.stack.includes('node:_http_client')) {
        return 'node-http';
      }
      if (error.stack.includes('node:_tls_wrap')) {
        return 'node-tls';
      }
      if (error.stack.includes('HttpsProxyAgent') || error.stack.includes('https-proxy-agent')) {
        return 'proxy-agent';
      }
    }
  } catch {
    // Error text/getters are never allowed to affect the observed request.
  }
  return 'other';
}

/**
 * Observe only the existing native silent GET. No observer means no listeners.
 * Seal before the caller's catch/finally can close browser contexts, so teardown
 * traffic cannot be mistaken for the failed operation. Never print request
 * objects, proxy payloads, headers, query strings, or raw errors/stacks.
 */
export async function withNativeHttpDiagnostics<Result>(
  browserName: string,
  operation: () => Promise<Result>,
  onObservation?: (observation: NativeHttpObservation) => void,
  targetMatchesExpected?: boolean,
): Promise<Result> {
  if (!onObservation) {
    return operation();
  }
  const browser = browserName === 'chromium' || browserName === 'webkit' ? browserName : 'other';
  const requests = new Map<ClientRequest, number>();
  const disposers: Array<() => void> = [];
  let matchedRequests = 0;
  let observations = 0;
  let sealed = false;
  const stop = () => {
    sealed = true;
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // Cleanup cannot replace the operation's original result/error.
      }
    }
    disposers.length = 0;
    requests.clear();
  };
  const observe = (observation: Omit<NativeHttpObservation, 'operation' | 'browser' | 'method' | 'path'>) => {
    if (sealed) {
      return;
    }
    try {
      // The fixed cap includes its marker. Stop collecting/listening at the cap.
      const truncated = ++observations === MAX_OBSERVATIONS || matchedRequests > MAX_REQUESTS;
      const event = truncated ? 'diagnostics-truncated' : observation.event;
      onObservation({
        ...observation,
        event,
        operation: 'native-silent-authorize',
        browser,
        method: 'GET',
        path: AUTHORIZE_PATH,
        targetMatchesExpected,
        ...(truncated ? { matchedRequests } : {}),
      });
      if (truncated) {
        stop();
      }
    } catch {
      // This new observation sink never becomes part of transport error handling.
      if (observations >= MAX_OBSERVATIONS || matchedRequests > MAX_REQUESTS) {
        stop();
      }
    }
  };
  const listen = (
    emitter: EventEmitter,
    event: string | symbol,
    callback: (...args: unknown[]) => void,
    once = false,
  ) => {
    if (sealed) {
      return;
    }
    const safeCallback = (...args: unknown[]) => {
      try {
        if (!sealed) {
          callback(...args);
        }
      } catch {
        // Node diagnostics subscribers and errorMonitor callbacks must not throw.
      }
    };
    if (once) {
      emitter.once(event, safeCallback);
    } else {
      emitter.on(event, safeCallback);
    }
    disposers.push(() => emitter.off(event, safeCallback));
  };
  const observeSocket = (socket: Socket, requestId: number, kind: 'proxy' | 'tls', request: ClientRequest) => {
    let localPort = describeTransportPort(socket.localPort);
    let remotePort = describeTransportPort(socket.remotePort);
    const ports = () => {
      localPort = describeTransportPort(socket.localPort) ?? localPort;
      remotePort = describeTransportPort(socket.remotePort) ?? remotePort;
      return { localPort, remotePort };
    };
    observe({
      event: kind === 'proxy' ? 'proxy-socket' : 'request-socket',
      requestId,
      socket: kind,
      ...ports(),
      ...(kind === 'proxy' ? requestState(request) : {}),
    });
    listen(socket, 'connect', () => {
      observe({ event: 'socket-connected', requestId, socket: kind, ...ports() });
    });
    if (socket instanceof TLSSocket) {
      listen(socket, 'secureConnect', () => {
        observe({ event: 'socket-secure', requestId, socket: kind, ...ports() });
      });
    }
    listen(socket, errorMonitor, (error) => {
      observe({
        event: 'socket-error',
        requestId,
        socket: kind,
        ...ports(),
        errorCode: describeTransportError(error),
        stackCategory: stackCategory(error),
        httpFrame: describeHttpErrorFrame(error),
      });
    });
    listen(socket, 'close', (hadError) => {
      observe({ event: 'socket-closed', requestId, socket: kind, ...ports(), hadError: hadError === true });
    });
  };
  const created = (message: unknown) => {
    try {
      if (
        sealed ||
        typeof message !== 'object' ||
        message === null ||
        !('request' in message) ||
        !(message.request instanceof ClientRequest)
      ) {
        return;
      }
      const request = message.request;
      if (
        request.method !== 'GET' ||
        (request.host !== 'api.boardsesh.com' && request.host !== 'api.boardsesh.test') ||
        request.path.split('?')[0] !== AUTHORIZE_PATH
      ) {
        return;
      }
      const requestId = ++matchedRequests;
      if (requestId > MAX_REQUESTS) {
        observe({ event: 'diagnostics-truncated', matchedRequests });
        return;
      }
      requests.set(request, requestId);
      observe({ event: 'request-created', requestId, ...requestState(request) });
      listen(request, errorMonitor, (error) => {
        observe({
          event: 'request-error',
          requestId,
          errorCode: describeTransportError(error),
          stackCategory: stackCategory(error),
          httpFrame: describeHttpErrorFrame(error),
          ...requestState(request),
        });
      });
      // proxy-agent emits this BEFORE returning the wrapped TLS socket. The
      // ordinary request 'socket' event occurs after Node's preflush checks.
      listen(
        request,
        'proxy',
        (payload) => {
          if (
            typeof payload === 'object' &&
            payload !== null &&
            'socket' in payload &&
            payload.socket instanceof Socket
          ) {
            observeSocket(payload.socket, requestId, 'proxy', request);
          }
        },
        true,
      );
      listen(
        request,
        'socket',
        (socket) => {
          if (socket instanceof Socket) {
            observeSocket(socket, requestId, 'tls', request);
          }
        },
        true,
      );
    } catch {
      // A diagnostics_channel subscriber otherwise turns errors into uncaught exceptions.
    }
  };
  const started = (message: unknown) => {
    try {
      if (
        typeof message === 'object' &&
        message !== null &&
        'request' in message &&
        message.request instanceof ClientRequest
      ) {
        const requestId = requests.get(message.request);
        if (requestId !== undefined) {
          observe({ event: 'request-start', requestId });
        }
      }
    } catch {
      // Observation cannot change the request's existing exception path.
    }
  };
  try {
    subscribe('http.client.request.created', created);
    disposers.push(() => unsubscribe('http.client.request.created', created));
    subscribe('http.client.request.start', started);
    disposers.push(() => unsubscribe('http.client.request.start', started));
  } catch {
    stop();
  }
  try {
    return await operation();
  } finally {
    observe({ event: 'operation-settled', matchedRequests });
    stop();
  }
}
