import { createRequire } from 'node:module';
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach } from 'vite-plus/test';

type Handler = (request: IncomingMessage, response: ServerResponse) => unknown;
export type GuardStats = {
  active: number;
  admitted: number;
  completed: number;
  capacity: number;
  activeCrawlers: number;
  peakCrawlers: number;
  crawlerRejected: number;
  activeAnonymousBoards: number;
  peakAnonymousBoards: number;
  anonymousBoardRejected: number;
  deadline: number;
  pressure: boolean;
};
type Guard = { wrap: (handler: Handler) => Handler; getStats: () => GuardStats; report: () => void; close: () => void };
type GuardOptions = {
  maxConcurrency?: number;
  maxCrawlerConcurrency?: number;
  maxAnonymousBoardConcurrency?: number;
  timeoutMs?: number;
  readHeap?: () => { used: number; limit: number };
  reportIntervalMs?: number;
  log?: (metrics: Record<string, unknown>) => void;
  now?: () => number;
  collect?: () => Promise<void>;
};
const { createPublicPageLoadGuard, isPublicCatalogueRequest, INDEXERS } = createRequire(import.meta.url)(
  '../../../scripts/public-page-load-guard.cjs',
) as {
  createPublicPageLoadGuard: (options?: GuardOptions) => Guard;
  isPublicCatalogueRequest: (method: string, requestUrl: string) => boolean;
  INDEXERS: readonly string[];
};
export { isPublicCatalogueRequest, INDEXERS };
export const CLIMB_PATH = '/moonboard/mini-2020/full/all/40/view/climb-uuid';
const servers: Server[] = [];
const guards: Guard[] = [];

export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

export function guardWith(options: GuardOptions = {}): Guard {
  const guard = createPublicPageLoadGuard({
    reportIntervalMs: 0,
    readHeap: () => ({ used: 10, limit: 100 }),
    ...options,
  });
  guards.push(guard);
  return guard;
}

export async function listen(handler: Handler): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected an HTTP port');
  }
  return address.port;
}

export function get(port: number, path = CLIMB_PATH, headers: Record<string, string> = {}) {
  return sendRequest(port, path, headers, 'GET');
}

export async function sendRequest(
  port: number,
  path: string,
  headers: Record<string, string>,
  method: 'GET' | 'HEAD' | 'POST',
) {
  return new Promise<{ status: number; headers: IncomingMessage['headers']; body: string }>((resolve, reject) => {
    const outgoing = request({ hostname: '127.0.0.1', port, path, method, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.once('error', reject);
      response.once('end', () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString(),
        }),
      );
    });
    outgoing.once('error', reject);
    outgoing.end();
  });
}

export async function eventually(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('HTTP lifecycle did not settle');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

afterEach(async () => {
  for (const guard of guards.splice(0)) {
    guard.close();
  }
  await Promise.all(
    servers.splice(0).map((server) => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    }),
  );
});
