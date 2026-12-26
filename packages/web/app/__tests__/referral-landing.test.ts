import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';

const home = 'https://www.boardsesh.com/';
function visit(path: string, headers: Record<string, string> = {}) {
  return middleware(new NextRequest(new URL(path, home), { headers }));
}

describe('permanent www invitation links', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['GET', 'HEAD'])('routes %s through the backend before locale handling', (method) => {
    vi.stubEnv('NEXT_PUBLIC_WS_URL', 'wss://ws.boardsesh.com/graphql');
    const request = new NextRequest(home + 'r/CrimpCrew?igsh=tracking&next=https://example.org', {
      method,
      headers: { 'accept-language': 'es', cookie: 'locale=es' },
    });
    const response = middleware(request);
    expect(response.headers.get('x-middleware-rewrite')).toBe('https://ws.boardsesh.com/share-links/r/crimpcrew');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, follow');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.cookies.has('bse_ref')).toBe(false);
  });

  it("does not pass Cloudflare's own headers on to the proxied backend host", () => {
    // Cloudflare can answer 403 (error 1000) to a request that brings CF-Connecting-IP.
    const response = visit('/r/maya', {
      'CF-Connecting-IP': '203.0.113.5',
      'CF-Connecting-IPv6': '2001:db8::1',
      'CF-Ray': '9abc-AMS',
      'True-Client-IP': '203.0.113.5',
      'CDN-Loop': 'cloudflare; loops=1',
      'User-Agent': 'Mozilla/5.0 (iPhone)',
      'X-Forwarded-For': '203.0.113.5',
    });
    // Next deletes every request header this list leaves out before it proxies.
    const forwarded = response.headers.get('x-middleware-override-headers')?.split(',') ?? [];
    expect(forwarded.sort()).toEqual(['cdn-loop', 'user-agent', 'x-forwarded-for']);
    expect(response.headers.get('x-middleware-request-user-agent')).toBe('Mozilla/5.0 (iPhone)');
  });

  it.each(['/r/', '/r/maya/x', '/r/a%2fb', '/r/' + 'x'.repeat(33)])('rejects malformed invitations at %s', (path) => {
    expect(visit(path).status).toBe(404);
  });

  it('never proxies a write', () => {
    const request = new NextRequest(home + 'r/maya', { method: 'POST' });
    expect(middleware(request).status).toBe(404);
  });
});

describe('desktop referral handoff', () => {
  it('hands an explicit visit to www and Expo without caching or forwarding the invitation', () => {
    const response = visit('/?bse_ref=CrimpCrew', { 'sec-fetch-dest': 'document', cookie: 'bse_ref=maya' });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(home);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.cookies.get('bse_ref')).toMatchObject({
      value: 'crimpcrew',
      domain: 'boardsesh.com',
      path: '/',
      maxAge: 86400,
      sameSite: 'lax',
      secure: true,
    });
  });

  it('retains other parameters and isolates non-production hosts', () => {
    const response = visit('https://review.preview.boardsesh.com/?bse_ref=maya&other=1');
    expect(response.headers.get('location')).toBe('https://review.preview.boardsesh.com/?other=1');
    expect(response.cookies.get('bse_ref')?.value).toBe('maya');
    expect(response.cookies.get('bse_ref')?.domain).toBeUndefined();
  });

  it.each(['?bse_ref=bad%2Fname', '?bse_ref=a&bse_ref=b', '?bse_ref=', '?bse_ref=' + 'a'.repeat(33)])(
    'drops an invalid invitation without overwriting a prior one (%s)',
    (query) => {
      const response = visit(query);
      expect(response.headers.get('location')).toBe(home);
      expect(response.cookies.has('bse_ref')).toBe(false);
    },
  );

  it('ignores prefetches, embeds and unrelated routes', () => {
    const cases: Record<string, string>[] = [{ purpose: 'prefetch' }, { 'sec-fetch-dest': 'image' }, { rsc: '1' }];
    for (const headers of cases) {
      expect(visit('/?bse_ref=maya', headers).cookies.has('bse_ref')).toBe(false);
    }
    expect(visit('/boards?bse_ref=maya').cookies.has('bse_ref')).toBe(false);
    expect(visit('/embed/board/test?bse_ref=maya').cookies.has('bse_ref')).toBe(false);
  });
});
