import { channel } from 'node:diagnostics_channel';

/**
 * Node publishes this after creating the error and before ordinary emission,
 * including onSocketNT failures before request.socket is assigned.
 * https://github.com/nodejs/node/blob/v22.24.0/lib/_http_client.js#L95-L109
 * https://github.com/nodejs/node/blob/v22.24.0/lib/_http_client.js#L957-L993
 */
const ERROR_CHANNEL = 'http.client.request.error';
const ERROR_CODES = [
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'ERR_SOCKET_CLOSED',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_PREMATURE_CLOSE',
] as const;
const HTTP_MODULES = {
  _http_client: 'http-client',
  _http_agent: 'http-agent',
  _http_outgoing: 'http-outgoing',
} as const;

interface HttpFrame {
  readonly label: (typeof HTTP_MODULES)[keyof typeof HTTP_MODULES] | 'other';
  readonly line: number | null;
  readonly column: number | null;
}

export interface NativeHttpErrorRecord {
  readonly code: (typeof ERROR_CODES)[number] | 'other';
  readonly frame: HttpFrame;
  readonly hasSocket: boolean;
  readonly destroyed: boolean;
  readonly closed: boolean;
  readonly aborted: boolean;
  readonly headersSent: boolean;
  readonly writableEnded: boolean;
  readonly reusedSocket: boolean;
}

type RecordSink = (record: NativeHttpErrorRecord) => unknown;
const OTHER_FRAME: HttpFrame = Object.freeze({ label: 'other', line: null, column: null });

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null;
}

function errorCode(error: unknown): NativeHttpErrorRecord['code'] {
  try {
    const code = isRecord(error) ? error.code : undefined;
    if (typeof code === 'string' && (ERROR_CODES as readonly string[]).includes(code)) {
      return code as NativeHttpErrorRecord['code'];
    }
  } catch {
    // Error getters are untrusted observation, never request handling.
  }
  return 'other';
}

function firstHttpFrame(error: unknown): HttpFrame {
  try {
    const stack = isRecord(error) ? error.stack : undefined;
    if (typeof stack !== 'string') {
      return OTHER_FRAME;
    }
    for (const line of stack.slice(0, 32_768).split('\n')) {
      if (!line.includes('node:_http_')) {
        continue;
      }
      // Stop at the first HTTP reference, including unknown/malformed frames.
      // Never skip it to find a later, more suggestive creation site.
      const direct = /^ {4}at node:(_http_[a-z_]+):([1-9]\d{0,4}):([1-9]\d{0,3})$/.exec(line);
      const named =
        /^ {4}at [A-Za-z_$][A-Za-z0-9_$.<> [\]]* \(node:(_http_[a-z_]+):([1-9]\d{0,4}):([1-9]\d{0,3})\)$/.exec(line);
      const frame = direct ?? named;
      if (!frame || !Object.hasOwn(HTTP_MODULES, frame[1])) {
        return OTHER_FRAME;
      }
      const lineNumber = Number(frame[2]);
      const column = Number(frame[3]);
      if (lineNumber > 5000 || column > 500) {
        return OTHER_FRAME;
      }
      return Object.freeze({
        label: HTTP_MODULES[frame[1] as keyof typeof HTTP_MODULES],
        line: lineNumber,
        column,
      });
    }
  } catch {
    // Lazy stack formatting and getters cannot affect the original error.
  }
  return OTHER_FRAME;
}

/** Subscribe only during one native silent GET; request/auth values stay in memory. */
export function observeNativeHttpErrors(
  targetURL: string,
  sink: RecordSink = (record) => console.info('[native-http-error]', record),
): { dispose(): void } {
  let disposed = false;
  let emitted = 0;
  let matchedRequest: object | undefined;
  let unsubscribe: (() => void) | undefined;
  try {
    const target = new URL(targetURL);
    const authority = target.host;
    const hostname = target.hostname;
    const path = `${target.pathname}${target.search}`;
    const protocol = target.protocol;
    const port = target.port || (protocol === 'https:' ? '443' : '80');
    const explicitAuthority = `${hostname}:${port}`;
    const errors = channel(ERROR_CHANNEL);
    const observe = (message: unknown) => {
      try {
        if (disposed || emitted >= 4 || !isRecord(message)) {
          return;
        }
        const request = message.request;
        if (!isRecord(request)) {
          return;
        }
        if (matchedRequest && request !== matchedRequest) {
          return;
        }
        if (request.method !== 'GET' || request.protocol !== protocol || request.path !== path) {
          return;
        }
        if (request.host !== hostname) {
          return;
        }
        const getHeader = request.getHeader;
        if (typeof getHeader !== 'function') {
          return;
        }
        const requestAuthority = Reflect.apply(getHeader, request, ['host']);
        // Node may retain an explicit default port when createConnection is used.
        if (requestAuthority !== authority && requestAuthority !== explicitAuthority) {
          return;
        }
        matchedRequest = request;
        const error = message.error;
        const record: NativeHttpErrorRecord = Object.freeze({
          code: errorCode(error),
          frame: firstHttpFrame(error),
          hasSocket: Boolean(request.socket),
          destroyed: request.destroyed === true,
          closed: request.closed === true,
          aborted: request.aborted === true,
          headersSent: request.headersSent === true,
          writableEnded: request.writableEnded === true,
          reusedSocket: request.reusedSocket === true,
        });
        emitted += 1;
        // A sink failure, including a rejected/throwing thenable, stays owned
        // by observation and cannot replace Node's ordinary error behavior.
        void Promise.resolve(sink(record)).catch(() => undefined);
      } catch {
        // Includes message/request/error getters, frame extraction and sinks.
      }
    };
    errors.subscribe(observe);
    unsubscribe = () => {
      errors.unsubscribe(observe);
    };
  } catch {
    // Diagnostics setup must never prevent the original request.
  }
  return {
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      try {
        unsubscribe?.();
      } catch {
        // Cleanup is also observation-only; preserve the original result/error.
      }
    },
  };
}

export async function withNativeHttpErrorObservation<Result>(
  targetURL: string,
  send: () => Promise<Result>,
  sink?: RecordSink,
): Promise<Result> {
  const observation = observeNativeHttpErrors(targetURL, sink);
  try {
    return await send();
  } finally {
    observation.dispose();
  }
}
