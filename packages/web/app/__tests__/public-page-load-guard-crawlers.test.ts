// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { CRAWLER_ALLOW_TOKENS, LOCALE_PATH_SEGMENTS } from '../lib/crawler-policy';
import {
  CLIMB_PATH,
  INDEXERS,
  deferred,
  eventually,
  get,
  guardWith,
  listen,
  sendRequest,
} from './fixtures/public-page-load-guard-http';

const brave = { 'user-agent': 'Mozilla/5.0 (compatible; Bravebot/1.0)' };
const google = { 'user-agent': 'Googlebot/2.1' };

describe('public catalogue crawler concurrency', () => {
  beforeEach(() => {
    vi.stubEnv('WEB_PUBLIC_RENDER_MAX_CONCURRENCY', undefined);
    vi.stubEnv('WEB_PUBLIC_CRAWLER_MAX_CONCURRENCY', undefined);
    vi.stubEnv('WEB_PUBLIC_RENDER_TIMEOUT_MS', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['3', 3],
    ['20', 16],
    ['0', 8],
    ['257', 8],
    ['1.5', 8],
  ] as const)('bounds the configured crawler limit %s within total capacity', async (limit, expected) => {
    vi.stubEnv('WEB_PUBLIC_CRAWLER_MAX_CONCURRENCY', limit);
    const log = vi.fn();
    const guard = guardWith({ log });
    const port = await listen(guard.wrap((_, response) => response.end('ok')));
    await get(port, CLIMB_PATH, brave);
    guard.report();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ maximum: 16, crawlerMaximum: expected }));
  });

  it('limits a distributed playlist burst to eight renders while eight other requests still fit', async () => {
    const log = vi.fn();
    const guard = guardWith({ log });
    const pending = deferred();
    const render = vi.fn();
    const port = await listen(
      guard.wrap(async (incoming, response) => {
        render(incoming.url);
        response.end('rendered');
        // A finished response can still have work running in the handler.
        await pending.promise;
      }),
    );
    const prefixes = ['', ...LOCALE_PATH_SEGMENTS.map((locale) => `/${locale}`)];
    const burst = await Promise.all(
      Array.from({ length: 18 }, (_, index) =>
        get(port, `${prefixes[index % prefixes.length]}/playlists/${Math.floor(index / prefixes.length)}`, {
          ...brave,
          'cf-connecting-ip': `192.0.2.${index + 1}`,
        }),
      ),
    );
    expect(burst.filter(({ status }) => status === 200)).toHaveLength(8);
    expect(burst.filter(({ status }) => status === 429)).toHaveLength(10);
    guard.report();
    const retry = await get(port, '/fr/b/board/40/view/climb?_rsc=test', {
      ...google,
      cookie: 'signed-in=true',
      rsc: '1',
    });
    expect(retry).toMatchObject({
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
    expect(retry.headers['set-cookie']).toBeUndefined();
    expect((await sendRequest(port, '/profile/climber', google, 'HEAD')).status).toBe(429);
    expect(render).toHaveBeenCalledTimes(8);
    guard.report();
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeCrawlers: 8,
        peakCrawlers: 8,
        crawlerMaximum: 8,
        crawlerRejected: 12,
        capacity: 0,
        pressureRejected: 0,
      }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Bravebot|Googlebot|192\.0\.2\.|playlists/);

    const visitors = await Promise.all(Array.from({ length: 8 }, () => get(port)));
    expect(visitors.every(({ status }) => status === 200)).toBe(true);
    expect(guard.getStats()).toMatchObject({ active: 16, activeCrawlers: 8 });
    const unavailable = { status: 503, headers: { 'retry-after': '5' } };
    expect(await get(port)).toMatchObject(unavailable);
    expect(await get(port, CLIMB_PATH, google)).toMatchObject(unavailable);
    pending.resolve();
    await eventually(() => guard.getStats().active === 0);
    expect(guard.getStats()).toMatchObject({ activeCrawlers: 0, completed: 16, capacity: 2 });
    expect((await get(port, CLIMB_PATH, google)).status).toBe(200);
  });

  it('does not charge visitors, user-triggered previews, or operational clients for indexing traffic', async () => {
    const guard = guardWith({ maxCrawlerConcurrency: 1 });
    const pending = deferred();
    const port = await listen(
      guard.wrap(async (incoming, response) => {
        response.end('ok');
        if (incoming.url === '/playlists/held') {
          await pending.promise;
        }
      }),
    );
    expect((await get(port, '/playlists/held', brave)).status).toBe(200);
    // The access policy includes operational clients and real browser identifiers.
    // Classify new entries deliberately before making their requests eligible for 429.
    const interactive = new Set([
      'google-inspectiontool',
      'twitterbot',
      'facebookexternalhit',
      'slackbot',
      'discordbot',
      'linkedinbot',
      'telegrambot',
      'whatsapp',
      'signalbot',
      'cardyb',
      'mastodon',
      'microsoftpreview',
      'skypeuripreview',
      'redditbot',
      'pinterest',
      'vkshare',
      'embedly',
      'iframely',
      'nuzzel',
      'quora link preview',
      'snap url preview',
      'applenewsbot',
      'sentryuptimebot',
      'aasa-bot',
      'googleassociationservice',
      'boardsesh-production-smoke',
      'esp32httpclient',
      'lzrvision-projector',
      'chatgpt-user',
      'claude-user',
      'perplexity-user',
      'cubot',
    ]);
    expect(new Set(INDEXERS)).toEqual(new Set(CRAWLER_ALLOW_TOKENS.filter((token) => !interactive.has(token))));
    for (const token of CRAWLER_ALLOW_TOKENS) {
      const reply = await get(port, '/es/gyms', { 'user-agent': `Mozilla/5.0 (${token.toUpperCase()}/1.0)` });
      expect(reply.status, token).toBe(interactive.has(token) ? 200 : 429);
    }
    for (const browser of ['Mozilla/5.0 (Linux; Android 14; CUBOT P50)', 'YandexSearch/1.0', 'Brave/1.0']) {
      expect((await get(port, CLIMB_PATH, { 'user-agent': browser })).status).toBe(200);
    }
    expect((await get(port, '/api/health', brave)).status).toBe(200);
    expect((await sendRequest(port, CLIMB_PATH, brave, 'POST')).status).toBe(200);
    pending.resolve();
    await eventually(() => guard.getStats().active === 0);
  });

  it('counts crawler streams until finish and prioritises global heap pressure', async () => {
    let used = 10;
    const guard = guardWith({ maxCrawlerConcurrency: 1, readHeap: () => ({ used, limit: 100 }) });
    const started = deferred();
    let finishStream!: () => void;
    const port = await listen(
      guard.wrap((incoming, response) => {
        if (incoming.url !== '/playlists/stream') {
          response.end('other');
          return;
        }
        response.write('start');
        finishStream = () => response.end('end');
        started.resolve();
      }),
    );
    const first = get(port, '/playlists/stream', brave);
    await started.promise;
    try {
      used = 71;
      expect(await get(port, CLIMB_PATH, google)).toMatchObject({ status: 503, headers: { 'retry-after': '5' } });
      used = 55;
      expect((await get(port, CLIMB_PATH, google)).status).toBe(429);
    } finally {
      finishStream();
      expect((await first).body).toBe('startend');
    }
    await eventually(() => guard.getStats().activeCrawlers === 0);
    expect((await get(port, CLIMB_PATH, google)).status).toBe(200);
    expect(guard.getStats()).toMatchObject({ pressureRejected: 1, crawlerRejected: 1, activeCrawlers: 0 });
  });
});
