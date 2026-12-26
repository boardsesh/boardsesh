import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { NextRequest } from 'next/server';
import { config, middleware } from '@/middleware';

const RENDER_QUERY = '?board_name=kilter&layout_id=1&size_id=10&set_ids=1,20&frames=p1085r15&thumbnail=1';

function visit(path: string, headers: Record<string, string> = {}) {
  return middleware(new NextRequest(new URL(path, 'https://www.boardsesh.com'), { headers }));
}

describe.each(['/api/internal/board-render', '/api/internal/board-geometry'])('backend rewrite %s', (path) => {
  afterEach(() => vi.unstubAllEnvs());

  it("reaches the backend without Cloudflare's own request headers", () => {
    // Cloudflare answers 403 (error 1000) to a proxied request that brings CF-Connecting-IP.
    const response = visit(path + RENDER_QUERY, {
      'CF-Connecting-IP': '203.0.113.5',
      'CF-IPCountry': 'NL',
      'CF-Ray': '9abc-AMS',
      'True-Client-IP': '203.0.113.5',
      'Accept-Encoding': 'gzip',
      'User-Agent': 'ESP32HTTPClient',
    });
    // Next deletes every request header this list leaves out before it proxies.
    const forwarded = response.headers.get('x-middleware-override-headers')?.split(',') ?? [];
    expect(forwarded.sort()).toEqual(['accept-encoding', 'user-agent']);
  });

  it('is left to the next.config rewrite, with no redirect, cookie or cache policy of its own', () => {
    const response = visit(path + RENDER_QUERY + '&session=abc', { cookie: 'boardsesh-locale=es' });
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('cache-control')).toBeNull();
    expect(response.headers.get('cdn-cache-control')).toBeNull();
  });

  it('runs in production for the ESP32 user agent flashed boards send', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('BOARDSESH_E2E', '');
    expect(visit(path, { 'user-agent': 'ESP32HTTPClient' }).status).toBe(200);
    expect(config.matcher).toContain(path);
  });
});
