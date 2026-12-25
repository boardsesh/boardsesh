// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { MARKETING_SESSION_COOKIE_SUBSTRINGS } from '../lib/marketing-page-cache';
import {
  CLIMB_PATH,
  deferred,
  eventually,
  get,
  guardWith,
  listen,
  sendRequest,
} from './fixtures/public-page-load-guard-http';

const board = '/b/wall/40/view/climb';
const crawler = { 'user-agent': 'Googlebot' };

describe('anonymous board climb concurrency', () => {
  beforeEach(() => {
    vi.stubEnv('WEB_PUBLIC_RENDER_MAX_CONCURRENCY', undefined);
    vi.stubEnv('WEB_ANONYMOUS_BOARD_MAX_CONCURRENCY', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['3', 3],
    ['18', 16],
    ['257', 6],
    ['0', 6],
    ['1.5', 6],
  ] as const)('bounds %s within total capacity', async (configured, expected) => {
    vi.stubEnv('WEB_ANONYMOUS_BOARD_MAX_CONCURRENCY', configured);
    const log = vi.fn();
    const guard = guardWith({ log });
    const port = await listen(guard.wrap((_, response) => response.end()));
    await get(port, board);
    guard.report();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ anonymousBoardMaximum: expected }));
  });

  it('shares six slots across clients, boards, locales and router requests until handlers settle', async () => {
    const log = vi.fn();
    const guard = guardWith({ log });
    const work = deferred();
    const render = vi.fn();
    const port = await listen(
      guard.wrap(async (incoming, response) => {
        render(incoming.url);
        response.end('ok');
        await work.promise;
      }),
    );
    try {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          get(port, (index % 2 ? '/fr' : '') + '/b/wall-' + index + '/30/view/climb', {
            'user-agent': 'Mozilla/5.0 Chrome/' + (145 + index),
            'cf-connecting-ip': '192.0.2.' + (index + 1),
          }),
        ),
      );
      expect(results.filter(({ status }) => status === 200)).toHaveLength(6);
      expect(results.filter(({ status }) => status === 429)).toHaveLength(4);
      guard.report();
      const reply = await get(port, '/zh-CN/b/also/25/view/some%2Fclimb/?_rsc=x', { rsc: '1' });
      expect(reply).toMatchObject({
        status: 429,
        body: '',
        headers: {
          'retry-after': '10',
          'cache-control': 'no-store',
          'cdn-cache-control': 'no-store',
          'vercel-cdn-cache-control': 'no-store',
          'content-length': '0',
        },
      });
      expect(reply.headers['set-cookie']).toBeUndefined();
      expect((await sendRequest(port, '/it/%62/also/25/%2576iew/climb', {}, 'HEAD')).status).toBe(429);
      expect(render).toHaveBeenCalledTimes(6);
      guard.report();
      expect(log).toHaveBeenLastCalledWith(
        expect.objectContaining({
          activeAnonymousBoards: 6,
          peakAnonymousBoards: 6,
          anonymousBoardRejected: 6,
          capacity: 0,
        }),
      );
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/wall-|Chrome|192\.0\.2/);
      for (const path of [CLIMB_PATH, '/b/wall', '/b/wall/40/list', '/api/health']) {
        expect((await get(port, path)).status).toBe(200);
      }
      expect((await sendRequest(port, board, {}, 'POST')).status).toBe(200);
    } finally {
      work.resolve();
    }
    await eventually(() => guard.getStats().activeAnonymousBoards === 0);
    expect((await get(port, board)).status).toBe(200);
  });

  it('recognises only nonempty session cookies and leaves the global limit in force', async () => {
    const guard = guardWith({ maxConcurrency: 2, maxAnonymousBoardConcurrency: 1 });
    const work = deferred();
    const port = await listen(
      guard.wrap(async (incoming, response) => {
        response.end();
        if (incoming.url?.endsWith('?hold')) {
          await work.promise;
        }
      }),
    );
    try {
      await get(port, board + '?hold');
      for (const cookie of [
        'signed-in=true',
        'other=boardsesh.session_token=test',
        'boardsesh.session_token=; x=y',
        'next-auth.session-token.extra=x',
        'prefix-boardsesh.session_token=x',
        'cf_clearance=test',
      ]) {
        expect((await get(port, board, { cookie })).status, cookie).toBe(429);
      }
      for (const name of [...MARKETING_SESSION_COOKIE_SUBSTRINGS, 'next-auth.session-token.0']) {
        for (const prefix of ['', '__Secure-']) {
          const cookie = 'lang=fr; ' + prefix + name + '=session; theme=dark';
          expect((await get(port, board, { cookie })).status, name).toBe(200);
        }
      }
      const session = { cookie: '__Secure-boardsesh.session_token=session' };
      expect((await get(port, board + '?hold', session)).status).toBe(200);
      expect((await get(port, board, session)).status).toBe(503);
      expect((await get(port, board)).status).toBe(503);
      expect(guard.getStats()).toMatchObject({ activeAnonymousBoards: 1, active: 2, capacity: 2 });
    } finally {
      work.resolve();
    }
  });

  it('counts both budgets for anonymous indexers without leaking either on rejection or stream completion', async () => {
    const guard = guardWith({ maxAnonymousBoardConcurrency: 1, maxCrawlerConcurrency: 1 });
    const started = deferred();
    let finish!: () => void;
    const port = await listen(
      guard.wrap((incoming, response) => {
        if (incoming.url === board) {
          response.write('start');
          finish = () => response.end('end');
          started.resolve();
        } else {
          response.end();
        }
      }),
    );
    const first = get(port, board, crawler);
    await started.promise;
    try {
      expect((await get(port, board + '?next')).status).toBe(429);
      expect((await get(port, CLIMB_PATH, crawler)).status).toBe(429);
      expect((await get(port, board + '?next', { ...crawler, cookie: 'boardsesh.session_token=x' })).status).toBe(429);
      expect(guard.getStats()).toMatchObject({
        active: 1,
        activeCrawlers: 1,
        activeAnonymousBoards: 1,
        crawlerRejected: 2,
        anonymousBoardRejected: 1,
      });
    } finally {
      finish();
      expect((await first).body).toBe('startend');
    }
    await eventually(() => guard.getStats().active === 0);
    expect(guard.getStats()).toMatchObject({ activeAnonymousBoards: 0, activeCrawlers: 0 });
    expect((await get(port, board + '?next', crawler)).status).toBe(200);
  });
});
