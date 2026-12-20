import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test';
import { ServerResponse } from 'node:http';
import { NextRequest } from 'next/server';
import { getClimbCacheTag, isClimbPurgeConfigured } from '@/app/lib/climb-cache-tag';
import { climbCachePaused, getClimbCacheGeneration } from '@/app/lib/climb-cache-state';

vi.mock('server-only', () => ({}));

const mockRevalidateTag = vi.fn();
vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mockRevalidateTag(...args),
}));

const cloudflare = vi.fn<typeof fetch>();
const zoneId = 'a'.repeat(32);
const climbUuid = 'AC9FCF7F-01FC-44BD-835C-FC41CB2224DA';
const tag = 'climb-ac9fcf7f01fc44bd835cfc41cb2224da';

function configurePurge() {
  vi.stubEnv('CLOUDFLARE_CLIMB_ZONE_ID', zoneId);
  vi.stubEnv('CLOUDFLARE_CLIMB_PURGE_TOKEN', 'test-token');
}

beforeEach(() => {
  mockRevalidateTag.mockClear();
  cloudflare.mockReset();
  vi.stubGlobal('fetch', cloudflare);
  vi.stubEnv('REVALIDATE_SECRET', 'test-secret');
  vi.stubEnv('CLOUDFLARE_CLIMB_PURGE_TOKEN', undefined);
  vi.stubEnv('CLOUDFLARE_CLIMB_ZONE_ID', undefined);
});

afterEach(() => {
  Reflect.deleteProperty(ServerResponse, Symbol.for('boardsesh.climb-cache-probe'));
  Reflect.deleteProperty(ServerResponse, Symbol.for('boardsesh.climb-cache-state'));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function importPost() {
  // Re-import per test so the module reads the current REVALIDATE_SECRET.
  vi.resetModules();
  const mod = await import('../route');
  return mod.POST;
}

function createRequest(body: unknown, authHeader?: string): NextRequest {
  return new NextRequest('http://localhost/api/internal/revalidate-climb', {
    method: 'POST',
    headers: authHeader
      ? { authorization: authHeader, 'content-type': 'application/json' }
      : { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/internal/revalidate-climb', () => {
  it('returns 401 when authorization header is missing', async () => {
    const POST = await importPost();
    const response = await POST(createRequest({ climbUuid: 'AC9F' }));
    expect(response.status).toBe(401);
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });

  it('returns 401 when bearer token does not match REVALIDATE_SECRET', async () => {
    configurePurge();
    const POST = await importPost();
    const response = await POST(createRequest({ climbUuid: 'AC9F' }, 'Bearer wrong-secret'));
    expect(response.status).toBe(401);
    expect(mockRevalidateTag).not.toHaveBeenCalled();
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it('returns 400 when body is not valid JSON', async () => {
    const POST = await importPost();
    const response = await POST(createRequest('not-json', 'Bearer test-secret'));
    expect(response.status).toBe(400);
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });

  it('returns 400 when climbUuid is missing', async () => {
    const POST = await importPost();
    const response = await POST(createRequest({}, 'Bearer test-secret'));
    expect(response.status).toBe(400);
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });

  it('returns 400 when climbUuid is not a string', async () => {
    const POST = await importPost();
    const response = await POST(createRequest({ climbUuid: 123 }, 'Bearer test-secret'));
    expect(response.status).toBe(400);
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });

  it('returns 204 and revalidates climb-${uuid} tag on a valid request', async () => {
    const POST = await importPost();
    const response = await POST(createRequest({ climbUuid: 'AC9FCF7F01FC44BD835CFC41CB2224DA' }, 'Bearer test-secret'));
    expect(response.status).toBe(204);
    expect(mockRevalidateTag).toHaveBeenCalledWith('climb-AC9FCF7F01FC44BD835CFC41CB2224DA', { expire: 0 });
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it('returns 401 when REVALIDATE_SECRET is unset (server misconfig)', async () => {
    delete process.env.REVALIDATE_SECRET;
    const POST = await importPost();
    const response = await POST(createRequest({ climbUuid: 'AC9F' }, 'Bearer anything'));
    expect(response.status).toBe(401);
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });
});

describe('Climb cache invalidation', () => {
  beforeEach(configurePurge);

  it('expires the exact Next tag before purging only the normalized zone tag', async () => {
    const POST = await importPost();
    cloudflare.mockResolvedValueOnce(Response.json({ success: true }));
    const response = await POST(createRequest({ climbUuid }, 'Bearer test-secret'));
    expect(response.status).toBe(204);
    expect(mockRevalidateTag).toHaveBeenCalledWith(`climb-${climbUuid}`, { expire: 0 });
    expect(mockRevalidateTag).toHaveBeenCalledBefore(cloudflare);
    expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(cloudflare).toHaveBeenCalledWith(
      `https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`,
      expect.objectContaining({
        method: 'POST',
        headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: [tag] }),
        redirect: 'error',
        cache: 'no-store',
      }),
    );
    expect(getClimbCacheTag(climbUuid.replaceAll('-', ''))).toBe(tag);
  });

  it.each(['short', 'abc,def', `${climbUuid}\n`, climbUuid.replace('-', ''), climbUuid.replace('A', 'G')])(
    'never sends non-UUID tag %j to Cloudflare',
    async (legacyId) => {
      const POST = await importPost();
      expect(getClimbCacheTag(legacyId)).toBeNull();
      expect((await POST(createRequest({ climbUuid: legacyId }, 'Bearer test-secret'))).status).toBe(204);
      expect(mockRevalidateTag).toHaveBeenCalledWith(`climb-${legacyId}`, { expire: 0 });
      expect(cloudflare).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['CLOUDFLARE_CLIMB_ZONE_ID', undefined],
    ['CLOUDFLARE_CLIMB_ZONE_ID', '../other-zone'],
    ['CLOUDFLARE_CLIMB_PURGE_TOKEN', undefined],
    ['CLOUDFLARE_CLIMB_PURGE_TOKEN', 'invalid token'],
  ] as const)('fails closed on malformed %s', async (key, setting) => {
    vi.stubEnv(key, setting);
    const POST = await importPost();
    expect(isClimbPurgeConfigured()).toBe(false);
    expect((await POST(createRequest({ climbUuid }, 'Bearer test-secret'))).status).toBe(502);
    expect(mockRevalidateTag).toHaveBeenCalledOnce();
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it.each([200, 403, 429])(
    'rejects an unsuccessful API envelope on %i without echoing upstream details',
    async (status) => {
      const POST = await importPost();
      cloudflare.mockResolvedValueOnce(Response.json({ success: false, errors: ['test-token'] }, { status }));
      const response = await POST(createRequest({ climbUuid }, 'Bearer test-secret'));
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain('test-token');
      expect(cloudflare).toHaveBeenCalledOnce();
    },
  );

  it('retries transient failures once within the same deadline', async () => {
    const POST = await importPost();
    cloudflare
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    expect((await POST(createRequest({ climbUuid }, 'Bearer test-secret'))).status).toBe(204);
    expect(cloudflare).toHaveBeenCalledTimes(2);
    expect(cloudflare.mock.calls[1][1]?.signal).toBe(cloudflare.mock.calls[0][1]?.signal);
  });

  it('bounds the entire retry sequence to under three seconds', async () => {
    const POST = await importPost();
    vi.useFakeTimers();
    cloudflare.mockRejectedValueOnce(new Error('transport unavailable')).mockImplementationOnce(
      (_, options) =>
        new Promise((_, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const pending = POST(createRequest({ climbUuid }, 'Bearer test-secret'));
    await vi.advanceTimersByTimeAsync(3000);
    expect((await pending).status).toBe(502);
    expect(cloudflare).toHaveBeenCalledTimes(2);
  });
});

describe('Climb cache admission', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });

  it('does not probe without credentials and backend authentication', async () => {
    const { canPurgeClimbCache } = await import('@/app/lib/climb-purge.server');
    expect(await canPurgeClimbCache()).toBe(false);
    configurePurge();
    vi.stubEnv('REVALIDATE_SECRET', undefined);
    expect(await canPurgeClimbCache()).toBe(false);
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it('shares one probe, expires success after an hour and retries denial after one minute', async () => {
    configurePurge();
    const { canPurgeClimbCache } = await import('@/app/lib/climb-purge.server');
    cloudflare
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    expect(await Promise.all([canPurgeClimbCache(), canPurgeClimbCache()])).toEqual([true, true]);
    expect(cloudflare.mock.calls[0][1]?.body).toBe(JSON.stringify({ tags: ['boardsesh-climb-purge-probe'] }));
    vi.advanceTimersByTime(3_599_999);
    expect(await canPurgeClimbCache()).toBe(true);
    expect(cloudflare).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(await canPurgeClimbCache()).toBe(false);
    vi.advanceTimersByTime(59_999);
    expect(await canPurgeClimbCache()).toBe(false);
    expect(cloudflare).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(await canPurgeClimbCache()).toBe(true);
    expect(cloudflare).toHaveBeenCalledTimes(3);
  });

  it('suspends admission on a failed real purge and never skips actual invalidations', async () => {
    configurePurge();
    const { canPurgeClimbCache, purgeClimbCache } = await import('@/app/lib/climb-purge.server');
    cloudflare
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    expect(await canPurgeClimbCache()).toBe(true);
    expect(await purgeClimbCache(climbUuid)).toBe(false);
    expect(await canPurgeClimbCache()).toBe(false);
    expect(await purgeClimbCache(climbUuid)).toBe(true);
    expect(cloudflare).toHaveBeenCalledTimes(3);
  });

  it('does not let a delayed successful probe overwrite a newer invalidation failure', async () => {
    configurePurge();
    const { canPurgeClimbCache, purgeClimbCache } = await import('@/app/lib/climb-purge.server');
    let resolveProbe!: (response: Response) => void;
    cloudflare
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveProbe = resolve;
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    const admission = canPurgeClimbCache();
    expect(await purgeClimbCache(climbUuid)).toBe(false);
    resolveProbe(Response.json({ success: true }));
    expect(await admission).toBe(false);
    expect(await canPurgeClimbCache()).toBe(false);
    expect(cloudflare).toHaveBeenCalledTimes(2);
  });

  it('shares probe results and failed route purges across independent renderer imports', async () => {
    configurePurge();
    const first = await import('@/app/lib/climb-purge.server');
    vi.resetModules();
    const second = await import('@/app/lib/climb-purge.server');
    expect(first.canPurgeClimbCache).not.toBe(second.canPurgeClimbCache);
    cloudflare
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    expect(await Promise.all([first.canPurgeClimbCache(), second.canPurgeClimbCache()])).toEqual([true, true]);
    expect(cloudflare).toHaveBeenCalledOnce();
    expect(getClimbCacheGeneration()).toBe(0);
    expect(climbCachePaused()).toBe(false);
    const POST = await importPost();
    expect((await POST(createRequest({ climbUuid }, 'Bearer test-secret'))).status).toBe(502);
    expect(getClimbCacheGeneration()).toBe(1);
    expect(climbCachePaused()).toBe(true);
    vi.advanceTimersByTime(15_000);
    expect(climbCachePaused()).toBe(false);
    expect(await first.canPurgeClimbCache()).toBe(false);
    expect(await second.canPurgeClimbCache()).toBe(false);
    expect(cloudflare).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(45_000);
    expect(await first.canPurgeClimbCache()).toBe(true);
    expect(await second.canPurgeClimbCache()).toBe(true);
    expect(cloudflare).toHaveBeenCalledTimes(3);
  });

  it('pauses from the first purge start until 15 seconds after the last overlapping result', async () => {
    configurePurge();
    const { purgeClimbCache } = await import('@/app/lib/climb-purge.server');
    let completeFirst!: (response: Response) => void;
    cloudflare
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          completeFirst = resolve;
        }),
      )
      .mockResolvedValueOnce(Response.json({ success: true }));
    expect(getClimbCacheGeneration()).toBe(0);
    const first = purgeClimbCache(climbUuid);
    expect(getClimbCacheGeneration()).toBe(1);
    expect(climbCachePaused()).toBe(true);
    vi.resetModules();
    const otherBundle = await import('@/app/lib/climb-purge.server');
    expect(await otherBundle.purgeClimbCache('f'.repeat(32))).toBe(true);
    expect(getClimbCacheGeneration()).toBe(2);
    vi.advanceTimersByTime(1_500);
    completeFirst(Response.json({ success: true }));
    expect(await first).toBe(true);
    vi.advanceTimersByTime(14_999);
    expect(climbCachePaused()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(climbCachePaused()).toBe(false);
    expect(getClimbCacheGeneration()).toBe(2);
  });

  it('never pauses for skipped invalidations', async () => {
    const { purgeClimbCache } = await import('@/app/lib/climb-purge.server');
    expect(await purgeClimbCache(climbUuid)).toBe(true);
    configurePurge();
    expect(await purgeClimbCache('legacy')).toBe(true);
    expect(getClimbCacheGeneration()).toBe(0);
    expect(climbCachePaused()).toBe(false);
    expect(cloudflare).not.toHaveBeenCalled();
  });
});
