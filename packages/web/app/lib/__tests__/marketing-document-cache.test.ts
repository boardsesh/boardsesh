// @vitest-environment node
import { createRequire } from 'node:module';
import { createServer, ServerResponse, type RequestListener } from 'node:http';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test';
import { installErrorResponseCdnCacheGuard } from '../error-response-cdn-cache.server';
import { approveMarketingDirectory, purgeMarketingRoutes } from '../marketing-document-cache.server';
import {
  MARKETING_CACHE_CONTROL,
  MARKETING_CDN_CACHE_CONTROL,
  MARKETING_ROUTES,
  marketingRoute,
} from '../marketing-page-cache';
import { SUPPORTED_LOCALES } from '../i18n/config';

const { canPurge, purge } = vi.hoisted(() => ({ canPurge: vi.fn(), purge: vi.fn() }));
vi.mock('../cloudflare-tag-purge.server', () => ({ canPurgeEdgeCache: canPurge, purgeEdgeTags: purge }));
const { createPublicPageLoadGuard } = createRequire(import.meta.url)('../../../scripts/public-page-load-guard.cjs') as {
  createPublicPageLoadGuard: () => { wrap: (handler: RequestListener) => RequestListener; close: () => void };
};
const guard = createPublicPageLoadGuard();
class GuardedResponse extends ServerResponse {}
installErrorResponseCdnCacheGuard(GuardedResponse);
const server = createServer(
  { ServerResponse: GuardedResponse },
  guard.wrap(async (request, response) => {
    await Promise.resolve();
    const fixture = request.headers['x-test'];
    response.setHeader('Content-Type', fixture === 'flight' ? 'text/x-component' : 'text/html');
    response.setHeader('Cache-Control', MARKETING_CACHE_CONTROL);
    response.setHeader('CDN-Cache-Control', MARKETING_CDN_CACHE_CONTROL);
    if (fixture === 'cookie') {
      response.setHeader('Set-Cookie', 'test=1');
    }
    if (fixture === 'error') {
      response.statusCode = 503;
    }
    if (fixture === 'redirect') {
      response.setHeader('location', '/login');
    }
    delete request.headers.rsc;
    const route = marketingRoute(request.url ?? '');
    if (route) {
      request.url = route.path;
      if (fixture === 'purge') {
        await purgeMarketingRoutes([route]);
      }
      if (fixture !== 'degraded') {
        approveMarketingDirectory(fixture === 'wrong' ? '/boards' : route.path);
      }
    }
    response.end('fixture');
  }),
);
let origin = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Missing loopback address');
  }
  origin = 'http://127.0.0.1:' + address.port;
});
beforeEach(() => {
  vi.stubEnv('MARKETING_REVALIDATE_SECRET', 'fixture');
  canPurge.mockResolvedValue(true);
  purge.mockResolvedValue(true);
});
afterAll(() => {
  vi.unstubAllEnvs();
  guard.close();
  server.close();
});
async function read(path: string, headers: Record<string, string> = {}) {
  const response = await fetch(origin + path, { headers, redirect: 'manual' });
  await response.text();
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('cdn-cache-control')).toBe('no-store');
  return response.headers;
}
it('uses unique URL and locale tags for all published documents', () => {
  expect(new Set(MARKETING_ROUTES.map((route) => route.tag)).size).toBe(78);
  expect(new Set(MARKETING_ROUTES.map((route) => route.locale))).toEqual(new Set(SUPPORTED_LOCALES));
});
it.each([
  ['/', 86400, 'marketing-en-US-home'],
  ['/fr/about', 2592000, 'marketing-fr-about'],
  ['/zh-CN', 86400, 'marketing-zh-CN-home'],
  ['/it/privacy', 86400, 'marketing-it-privacy'],
  ['/apps/kilter', 2592000, 'marketing-en-US-apps-kilter'],
  ['/es/gyms/tension', 3600, 'marketing-es-gyms-tension,marketing-directory-gyms'],
  ['/boards', 3600, 'marketing-en-US-boards,marketing-directory-boards'],
  ['/spraywalls/find', 900, 'marketing-en-US-spraywalls-find,marketing-directory-spraywalls'],
] as const)('admits %s for Cloudflare alone', async (path, ttl, tag) => {
  const headers = await read(path);
  expect(headers.get('cloudflare-cdn-cache-control')).toBe(`public, s-maxage=${ttl}, must-revalidate`);
  expect(headers.get('cache-tag')).toBe(tag);
});
it.each(['cookie', 'error', 'redirect', 'flight', 'wrong', 'degraded'])('denies %s', async (fixture) => {
  expect((await read('/fr/gyms', { 'x-test': fixture })).has('cache-tag')).toBe(false);
});
it.each(['/developers/gym-mcp', '/it/developers/gym-mcp', '/support', '/gyms?q=sydney', '/apps?ref=x', '/auth/login'])(
  'excludes %s',
  async (path) => {
    expect((await read(path)).has('cache-tag')).toBe(false);
  },
);
it.each<Record<string, string>>([
  { rsc: '1' },
  { authorization: 'Bearer test' },
  { cookie: 'boardsesh.session_token=abc' },
  { cookie: 'boardsesh-locale=fr' },
])('rejects original request headers %j', async (headers) => {
  expect((await read('/about', headers)).has('cache-tag')).toBe(false);
});
it('denies a failed probe and untagged fallback during a targeted purge', async () => {
  canPurge.mockResolvedValueOnce(false);
  expect((await read('/apps')).has('cache-tag')).toBe(false);
  expect((await read('/apps', { 'x-test': 'purge' })).has('cache-tag')).toBe(false);
  expect(purge).toHaveBeenCalledWith(['marketing-en-US-apps']);
  expect((await read('/apps')).has('cache-tag')).toBe(false);
  expect((await read('/apps/woods')).get('cache-tag')).toBe('marketing-en-US-apps-woods');
});
