import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { handleGymMapSnapshot } from '../handlers/gym-map-snapshot';
import { getGymMapSnapshot } from '../lib/gym-map-snapshot/cache';
import { RateLimitError } from '../utils/rate-limiter';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn(async () => {}) }));
vi.mock('../lib/gym-map-snapshot/cache', () => ({ getGymMapSnapshot: vi.fn() }));

type CapturedResponse = { status: number; headers: Record<string, string> };

function callSnapshot(remoteAddress: string, headers: Record<string, string>): Promise<CapturedResponse> {
  const captured: Record<string, string> = {};
  let status = 0;
  return new Promise((resolve, reject) => {
    const res = {
      setHeader: (name: string, value: string) => {
        captured[name] = value;
      },
      writeHead: (code: number, headerBag?: Record<string, string | number>) => {
        status = code;
        for (const [name, value] of Object.entries(headerBag ?? {})) {
          captured[name] = String(value);
        }
      },
      end: () => resolve({ status, headers: captured }),
    } as unknown as ServerResponse;
    const req = { method: 'GET', headers, socket: { remoteAddress } } as unknown as IncomingMessage;
    handleGymMapSnapshot(req, res).catch(reject);
  });
}

afterEach(() => {
  vi.mocked(checkRateLimitRedis).mockReset();
});

describe('GET /gyms/map/v1.json rate limit', () => {
  it('keys the 429 on the trusted client address, never a forged cf-connecting-ip', async () => {
    const publicPeer = '198.51.100.23';
    vi.mocked(checkRateLimitRedis).mockRejectedValue(new RateLimitError(30));

    // A public peer that is not Cloudflare: its headers name nobody.
    const forged = await callSnapshot(publicPeer, { 'cf-connecting-ip': '192.0.2.10' });
    await callSnapshot(publicPeer, { 'cf-connecting-ip': '192.0.2.11', 'x-forwarded-for': '192.0.2.12' });
    // A Cloudflare edge peer: its cf-connecting-ip is the visitor.
    await callSnapshot('173.245.48.1', { 'cf-connecting-ip': '198.51.100.77' });

    expect(forged.status).toBe(429);
    expect(forged.headers['Retry-After']).toBe('30');
    // A shed response must never be cached, or the edge would serve the 429 in
    // place of the map for as long as it held it.
    expect(forged.headers['Cache-Control']).toBe('no-store');
    expect(vi.mocked(checkRateLimitRedis).mock.calls.map(([key, bucket]) => [key, bucket])).toEqual([
      [publicPeer, 'gym-map-snapshot'],
      [publicPeer, 'gym-map-snapshot'],
      ['198.51.100.77', 'gym-map-snapshot'],
    ]);
    expect(getGymMapSnapshot).not.toHaveBeenCalled();
  });
});
