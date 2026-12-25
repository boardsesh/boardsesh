import { ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('server-only', () => ({}));

const cloudflare = vi.fn<typeof fetch>();
const zoneId = 'a'.repeat(32);
const userId = '0b6a7b1e-6f0a-4c0e-9a51-3f3d2a1c4e5f';
const keys = [`avatars/${userId}.jpg`, `avatars/${userId}.jpg@64.jpg`];

beforeEach(() => {
  cloudflare.mockReset();
  cloudflare.mockImplementation(async () => Response.json({ success: true }));
  vi.stubGlobal('fetch', cloudflare);
  vi.stubEnv('REVALIDATE_SECRET', 'test-secret');
  vi.stubEnv('CLOUDFLARE_CLIMB_ZONE_ID', zoneId);
  vi.stubEnv('CLOUDFLARE_CLIMB_PURGE_TOKEN', 'test-token');
});

afterEach(() => {
  Reflect.deleteProperty(ServerResponse, Symbol.for('boardsesh.climb-cache-probe'));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function post(body: unknown, authorization: string | null = 'Bearer test-secret'): Promise<Response> {
  // Re-import per test so the module reads the current REVALIDATE_SECRET.
  vi.resetModules();
  const { POST } = await import('../route');
  return POST(
    new Request('http://localhost/api/internal/purge-avatar', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

describe('POST /api/internal/purge-avatar', () => {
  it.each([null, 'Bearer wrong-secret'])('refuses the authorization header %j', async (authorization) => {
    expect((await post({ keys }, authorization)).status).toBe(401);
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it('refuses every caller while REVALIDATE_SECRET is unset', async () => {
    vi.stubEnv('REVALIDATE_SECRET', undefined);
    expect((await post({ keys }, 'Bearer undefined')).status).toBe(401);
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it('purges each file on the media domain by prefix, so every ?v= goes', async () => {
    expect((await post({ keys })).status).toBe(204);
    expect(cloudflare).toHaveBeenCalledOnce();
    const [url, options] = cloudflare.mock.calls[0];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`);
    expect(options?.body).toBe(
      JSON.stringify({
        prefixes: [`media.boardsesh.com/avatars/${userId}.jpg`, `media.boardsesh.com/avatars/${userId}.jpg@64.jpg`],
      }),
    );
  });

  it.each([
    ['not-json'],
    [null],
    [{}],
    [{ keys: [] }],
    [{ keys: 'avatars/a.jpg' }],
    [{ keys: [1] }],
    [{ keys: Array.from({ length: 101 }, (_, index) => `avatars/user-${index}.jpg`) }],
    // Anything wider than one file of one account.
    [{ keys: ['avatars/'] }],
    [{ keys: [...keys, 'avatars/user'] }],
    [{ keys: ['gym-logos/a.jpg'] }],
    [{ keys: ['avatars/a/../../spray-walls/b.jpg'] }],
    [{ keys: ['avatars/a.jpg?v=1'] }],
  ])('answers 400 to %j', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it.each([
    ['Cloudflare refuses', () => cloudflare.mockResolvedValueOnce(new Response('test-token', { status: 403 }))],
    ['the purge token is not set', () => vi.stubEnv('CLOUDFLARE_CLIMB_PURGE_TOKEN', undefined)],
  ])('answers 502 when %s, so the backend tries again', async (_reason, arrange) => {
    arrange();
    const response = await post({ keys });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('test-token');
  });

  it('leaves the climb cache alone when it fails', async () => {
    const { canPurgeEdgeCache } = await import('@/app/lib/cloudflare-tag-purge.server');
    expect(await canPurgeEdgeCache()).toBe(true);
    cloudflare.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect((await post({ keys })).status).toBe(502);
    expect(await canPurgeEdgeCache()).toBe(true);
  });
});
