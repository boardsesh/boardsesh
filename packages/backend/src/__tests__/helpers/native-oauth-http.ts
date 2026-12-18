import { EventEmitter } from 'node:events';
import type { Socket } from 'node:net';
import { vi } from 'vite-plus/test';

// ---------------------------------------------------------------------------
// Request / response helpers (mirror native-auth-credentials.test.ts)
// ---------------------------------------------------------------------------

export interface MockReq extends EventEmitter {
  method?: string;
  url?: string;
  headers: Record<string, string | string[]>;
  socket: Partial<Socket>;
  destroy: () => void;
}

export function makeRequest(opts: {
  method: string;
  body?: unknown;
  rawBody?: string;
  remoteAddress?: string;
}): MockReq {
  const emitter = new EventEmitter() as MockReq;
  emitter.method = opts.method;
  emitter.url = '/auth/native/oauth';
  emitter.headers = {};
  emitter.socket = { remoteAddress: opts.remoteAddress ?? '127.0.0.1' };
  emitter.destroy = vi.fn();

  setImmediate(() => {
    if (opts.rawBody !== undefined) {
      emitter.emit('data', Buffer.from(opts.rawBody, 'utf8'));
    } else if (opts.body !== undefined) {
      emitter.emit('data', Buffer.from(JSON.stringify(opts.body), 'utf8'));
    }
    emitter.emit('end');
  });

  return emitter;
}

export interface MockRes {
  statusCode: number;
  body: string;
  headers: Record<string, unknown>;
  headersSent: boolean;
  writeHead: (status: number, headers?: Record<string, unknown>) => void;
  end: (body?: string) => void;
  setHeader: (name: string, value: unknown) => void;
}

export function makeResponse(): MockRes {
  const res: MockRes = {
    statusCode: 0,
    body: '',
    headers: {},
    headersSent: false,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headersSent = true;
      if (headers) {
        Object.assign(this.headers, headers);
      }
    },
    end(body) {
      if (body !== undefined) {
        this.body = body;
      }
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
  };
  return res;
}

export function parseBody(res: MockRes): Record<string, unknown> {
  return JSON.parse(res.body) as Record<string, unknown>;
}
