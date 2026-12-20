// @vitest-environment node
import { createRequire } from 'node:module';
import { createServer, ServerResponse, type RequestListener } from 'node:http';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test';
import { installErrorResponseCdnCacheGuard } from '../error-response-cdn-cache.server';
import { markNeutralClimbShell, prepareClimbDocument, publicClimbDependencies } from '../climb-document-cache.server';
import type { FrontDoorRelatedContent } from '../data/front-door-data.server';

const { visible, canPurge } = vi.hoisted(() => ({ visible: vi.fn(), canPurge: vi.fn() }));
vi.mock('../climb-purge.server', () => ({ canPurgeClimbCache: canPurge }));
vi.mock('../data/public-catalogue-climbs.server', () => ({ arePublicCatalogueClimbs: visible }));

const { createPublicPageLoadGuard } = createRequire(import.meta.url)('../../../scripts/public-page-load-guard.cjs') as {
  createPublicPageLoadGuard: () => { wrap: (handler: RequestListener) => RequestListener; close: () => void };
};
const guard = createPublicPageLoadGuard();
const uuid = 'a'.repeat(32);
const linked = 'b'.repeat(32);
const path = '/kilter/original/12x12-square/screw_bolt/40/view/example-' + uuid;
const content = {
  similarClimbs: {
    status: 'loaded',
    items: [{ uuid: linked }],
    nearby: { status: 'loaded', items: [{ uuid: linked }], grade: 'V1' },
  },
  betaLinks: { status: 'loaded', items: [] },
} as unknown as FrontDoorRelatedContent;

class GuardedResponse extends ServerResponse {}
installErrorResponseCdnCacheGuard(GuardedResponse);
const server = createServer(
  { ServerResponse: GuardedResponse },
  guard.wrap(async (request, response) => {
    const fixture = request.headers['x-test'];
    if (fixture !== 'personalized') {
      markNeutralClimbShell();
    }
    await prepareClimbDocument(request.url ?? '', 'kilter', uuid, Promise.resolve(content));
    response.setHeader('Content-Type', fixture === 'flight' ? 'text/x-component' : 'text/html; charset=utf-8');
    if (fixture === 'cookie') {
      response.setHeader('Set-Cookie', 'test=1');
    }
    if (fixture === 'override') {
      response.writeHead(200, { 'Cloudflare-CDN-Cache-Control': 'public' });
    } else {
      response.statusCode = Number(fixture) || 200;
    }
    response.end('fixture');
  }),
);
let origin: string;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected loopback test server');
  }
  origin = 'http://127.0.0.1:' + address.port;
});
beforeEach(() => {
  vi.stubEnv('CLOUDFLARE_CLIMB_PURGE_TOKEN', 'fixture');
  vi.stubEnv('CLOUDFLARE_CLIMB_ZONE_ID', 'a'.repeat(32));
  vi.stubEnv('REVALIDATE_SECRET', 'fixture');
  visible.mockClear();
  canPurge.mockResolvedValue(true);
  visible.mockResolvedValue(true);
});
afterAll(() => {
  vi.unstubAllEnvs();
  guard.close();
  server.close();
});

async function read(headers: Record<string, string> = {}, url = path) {
  const response = await fetch(origin + url, { headers, redirect: 'manual' });
  await response.text();
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('cdn-cache-control')).toBe('no-store');
  return response.headers;
}
const ttl = 'cloudflare-cdn-cache-control';
it('gives only Cloudflare the month and tags every distinct public dependency', async () => {
  const [eligible, signed] = await Promise.all([read(), read({ cookie: 'boardsesh.session_token=abc' })]);
  expect(eligible.get(ttl)).toBe('public, s-maxage=2592000, must-revalidate');
  expect(eligible.get('cache-tag')).toBe('climb-' + uuid + ',climb-' + linked);
  expect(visible).toHaveBeenCalledTimes(1);
  expect(visible).toHaveBeenCalledWith('kilter', [uuid, linked]);
  expect(signed.get(ttl)).toBe('no-store');
  expect(signed.has('cache-tag')).toBe(false);
});
it.each(['cookie', 'personalized', 'flight', 'override', '204', '302', '404', '500', '503'])(
  'vetoes %s responses',
  async (fixture) => {
    expect((await read({ 'x-test': fixture })).get(ttl)).toBe('no-store');
  },
);
it.each([
  'authorization',
  'rsc',
  'next-url',
  'next-router-prefetch',
  'next-router-state-tree',
  'next-router-segment-prefetch',
  'x-nextjs-data',
])('rejects %s', async (name) => {
  expect((await read({ [name]: '1' })).get(ttl)).toBe('no-store');
});
it.each([
  '__Secure-next-auth.session-token.0=abc',
  'boardsesh-locale=es',
  '__Secure-boardsesh.bridged_session_token=abc',
])('bypasses %s', async (cookie) => {
  expect((await read({ cookie })).get(ttl)).toBe('no-store');
});
it.each([
  path + '?invite=abc',
  path + '?_rsc=1',
  '/es' + path,
  '/b/wall/40/view/' + uuid,
  path.replace('kilter', 'spray'),
  path.replace('kilter', 'quantum'),
])('rejects %s', async (url) => {
  expect((await read({}, url)).get(ttl)).toBe('no-store');
});
it('fails closed without configuration, permission, visibility or a working database', async () => {
  canPurge.mockResolvedValueOnce(false);
  expect((await read()).get(ttl)).toBe('no-store');
  visible.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline'));
  expect((await read()).get(ttl)).toBe('no-store');
  expect((await read()).get(ttl)).toBe('no-store');
  vi.stubEnv('CLOUDFLARE_CLIMB_PURGE_TOKEN', undefined);
  expect((await read()).get(ttl)).toBe('no-store');
});
it('keeps beta and unavailable sections live', () => {
  expect(
    publicClimbDependencies(uuid, { ...content, betaLinks: { status: 'loaded', items: [], hasMore: true } }),
  ).toBeNull();
  expect(publicClimbDependencies(uuid, { ...content, betaLinks: { status: 'unavailable' } })).toBeNull();
  expect(publicClimbDependencies(uuid, { ...content, similarClimbs: { status: 'unavailable' } })).toBeNull();
});
