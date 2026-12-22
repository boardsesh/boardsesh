import { EventEmitter, once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { handleShareHost, handleShareLinksApi } from '../handlers/public-share-links';
import { issuePublicShare, resolvePublicShare } from '../services/public-share-links';
import {
  flushPublicShareUsage,
  observePublicShare,
  recordShareAllocation,
  startPublicShareUsageReporter,
} from '../services/public-share-usage';
import { RateLimitError } from '../utils/rate-limiter';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';

const { log, warn } = vi.hoisted(() => ({ log: vi.fn(), warn: vi.fn() }));
vi.mock('../utils/logger', () => ({ logger: { info: log, warn } }));
vi.mock('../services/public-share-links', () => ({ issuePublicShare: vi.fn(), resolvePublicShare: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  flushPublicShareUsage();
  vi.resetAllMocks();
});

describe('short-link HTTP measurements', () => {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const handle = url.pathname.startsWith('/share-links') ? handleShareLinksApi : handleShareHost;
    void handle(req, res, url);
  });
  let origin: string;

  beforeAll(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Missing HTTP test port');
    }
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.close();
    await once(server, 'close');
  });

  async function send(path: string, method = 'GET', body?: string) {
    const response = await fetch(origin + path, {
      method,
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    await response.text();
    return response.status;
  }

  it('separates invalid paths from unknown destinations, without recording any identifiers', async () => {
    const path = '/u/Secret01';
    const destination = { path: '/profile/exampleClimber' };
    vi.mocked(resolvePublicShare)
      .mockResolvedValue(null)
      .mockResolvedValueOnce(destination)
      .mockResolvedValueOnce(destination);
    vi.mocked(issuePublicShare).mockResolvedValueOnce('https://bse.sh' + path);
    expect(await send(path + '?ref=trackingToken')).toBe(302);
    expect(await send(path, 'HEAD')).toBe(302);
    expect(await send(path)).toBe(404);
    expect(await send('/u/bad')).toBe(404);
    expect(await send('/share-links' + path)).toBe(404);
    expect(await send('/share-links/u/bad')).toBe(404);
    expect(await send('/share-links', 'POST', JSON.stringify(destination))).toBe(200);
    expect(await send('/share-links', 'POST', '{}')).toBe(404);

    flushPublicShareUsage();
    expect(log).toHaveBeenCalledTimes(5);
    for (const [operation, status, requests, invalid] of [
      ['redirect', 302, 2, 0],
      ['redirect', 404, 2, 1],
      ['lookup', 404, 2, 1],
      ['issue', 200, 1, 0],
      ['issue', 404, 1, 1],
    ]) {
      expect(log).toHaveBeenCalledWith('[public-share] request summary', {
        event: 'public_share.usage',
        operation,
        status,
        requests,
        invalid,
        latencyMs: expect.any(Object),
        p95Ms: expect.any(Number),
      });
    }
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Secret01|exampleClimber|trackingToken|127\.0\.0\.1/);
  });

  it('includes successful API lookups, throttling and service errors', async () => {
    const path = '/c/1234ABCD';
    vi.mocked(resolvePublicShare)
      .mockResolvedValueOnce({ path: '/climb' })
      .mockRejectedValueOnce(new Error('sensitive'));
    expect(await send('/share-links' + path)).toBe(200);
    vi.mocked(checkRateLimitRedis).mockRejectedValueOnce(new RateLimitError(10));
    expect(await send(path)).toBe(429);
    expect(await send(path)).toBe(503);
    flushPublicShareUsage();
    expect(log).toHaveBeenCalledTimes(3);
    expect(log.mock.calls.map(([, fields]) => [fields.operation, fields.status])).toEqual([
      ['lookup', 200],
      ['redirect', 429],
      ['redirect', 503],
    ]);
    expect(JSON.stringify([log.mock.calls, warn.mock.calls])).not.toMatch(/1234ABCD|sensitive/);
  });

  it('ignores the homepage, association files and CORS preflights', async () => {
    expect(await send('/')).toBe(302);
    expect(await send('/.well-known/assetlinks.json')).toBe(200);
    expect(await send('/.well-known/apple-app-site-association')).toBe(200);
    expect(await send('/share-links', 'OPTIONS')).toBe(200);
    flushPublicShareUsage();
    expect(log).not.toHaveBeenCalled();
  });
});

describe('short-link minute summaries', () => {
  function complete(durationMs: number, finished = true) {
    const response = Object.assign(new EventEmitter(), { writableFinished: finished, statusCode: 302 });
    observePublicShare(response as ServerResponse, 'redirect');
    vi.advanceTimersByTime(durationMs);
    response.emit('close');
  }

  it('emits mergeable fixed buckets per minute, including overflow and disconnects', () => {
    vi.useFakeTimers();
    const timer = startPublicShareUsageReporter();
    try {
      for (let count = 0; count < 18; count += 1) {
        complete(10);
      }
      complete(11);
      complete(26);
      complete(5, false);
      recordShareAllocation('created');
      recordShareAllocation('reused');
      expect(log).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60_000);
      expect(log).toHaveBeenCalledWith('[public-share] code allocations', {
        event: 'public_share.allocations',
        created: 1,
        reused: 1,
      });
      expect(log).toHaveBeenCalledWith(
        '[public-share] request summary',
        expect.objectContaining({
          status: 302,
          requests: 20,
          latencyMs: expect.objectContaining({ 10: 18, 25: 1, 50: 1, overflow: 0 }),
          p95Ms: 25,
        }),
      );
      expect(log).toHaveBeenCalledWith(
        '[public-share] request summary',
        expect.objectContaining({ status: 0, requests: 1 }),
      );
      vi.advanceTimersByTime(60_000);
      expect(log).toHaveBeenCalledTimes(3);
      complete(60_001);
      flushPublicShareUsage();
      expect(log).toHaveBeenLastCalledWith(
        '[public-share] request summary',
        expect.objectContaining({
          requests: 1,
          latencyMs: expect.objectContaining({ 60000: 0, overflow: 1 }),
          p95Ms: null,
        }),
      );
    } finally {
      clearInterval(timer);
    }
  });

  it('isolates log transport failures and still resets the window', () => {
    log.mockImplementationOnce(() => {
      throw new Error('log transport unavailable');
    });
    recordShareAllocation('created');
    expect(flushPublicShareUsage).not.toThrow();
    flushPublicShareUsage();
    expect(log).toHaveBeenCalledTimes(1);
  });
});
