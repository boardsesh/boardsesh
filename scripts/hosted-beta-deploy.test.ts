import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import manifest from '../infra/video/wrangler.json';
import { prepareVideoDeployment, verifyVideoDeployment } from './hosted-beta-deploy';

const accountId = 'a'.repeat(32);
const apiToken = 'test-cloudflare-token';
const serviceToken = 's'.repeat(48);
const api = 'https://api.cloudflare.com/client/v4';
const account = `${api}/accounts/${accountId}`;
const hostname = 'video.boardsesh.com';
const domainPath = `/workers/domains?hostname=${hostname}`;
const dnsPath = `/zones/zone-id/dns_records?name=${hostname}`;
const lifecycle = '/r2/buckets/boardsesh-beta-sources/lifecycle';
const workerDomain = { hostname, service: 'boardsesh-hosted-beta', enabled: true };
const foreignRule = {
  id: 'other-policy',
  enabled: true,
  conditions: { prefix: 'other/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 86400 } },
};

function mockCloudflare({ persistLifecycle = true, unsignedStatus = 404, videoStatus = 'missing' } = {}) {
  vi.stubEnv('CLOUDFLARE_ZONE_ID', undefined);
  const responses = new Map<string, unknown>([
    [domainPath, []],
    ['/zones?name=boardsesh.com', [{ id: 'zone-id', name: 'boardsesh.com' }]],
    [dnsPath, []],
    ['/r2/buckets/boardsesh-beta-sources/domains/custom', { domains: [] }],
    ['/r2/buckets/boardsesh-beta-sources/domains/managed', { enabled: false }],
    ['/r2/buckets/boardsesh-beta-playback/domains/custom', { domains: [] }],
    ['/r2/buckets/boardsesh-beta-playback/domains/managed', { enabled: false }],
    [lifecycle, { rules: [foreignRule] }],
    ['/queues?name=boardsesh-beta-failures', []],
    ['/queues?name=boardsesh-beta-encode', [{ queue_name: 'boardsesh-beta-encode' }]],
  ]);
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const probes: Request[] = [];
  const reads: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(`${api}/`)) {
      probes.push(request);
      if (!request.headers.has('authorization')) {
        return new Response(null, { status: unsignedStatus });
      }
      return Response.json({ status: videoStatus });
    }
    expect(request.headers.get('authorization')).toBe(`Bearer ${apiToken}`);
    const path = request.url.slice(request.url.startsWith(account) ? account.length : api.length);
    if (request.method === 'GET') {
      reads.push(path);
      if (!responses.has(path)) {
        throw new Error(`Unexpected read of ${path}`);
      }
      return Response.json({ success: true, result: responses.get(path) });
    }
    const body = (await request.json()) as Record<string, unknown>;
    writes.push({ path, body });
    if (request.method === 'PUT' && path === lifecycle) {
      if (persistLifecycle) {
        responses.set(path, body);
      }
    } else if (request.method === 'POST' && path === '/queues' && typeof body.queue_name === 'string') {
      responses.set(`/queues?name=${body.queue_name}`, [body]);
    } else {
      throw new Error(`Unexpected write to ${path}`);
    }
    return Response.json({ success: true, result: body });
  });
  return { responses, writes, probes, reads };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('private video deployment', () => {
  it('installs the seven-day expiry once, preserves other rules and creates only missing queues', async () => {
    const { writes, reads } = mockCloudflare();
    await prepareVideoDeployment(accountId, apiToken);
    expect(writes).toContainEqual({
      path: lifecycle,
      body: {
        rules: [
          foreignRule,
          {
            id: 'boardsesh-beta-sources-7d',
            enabled: true,
            conditions: { prefix: 'uploads/' },
            deleteObjectsTransition: { condition: { type: 'Age', maxAge: 604800 } },
          },
        ],
      },
    });
    expect(writes).toContainEqual({
      path: '/queues',
      body: { queue_name: manifest.queues.consumers[0].dead_letter_queue },
    });
    expect(reads).toContain(`/queues?name=${manifest.queues.producers[0].queue}`);
    expect(writes).toHaveLength(2);
    writes.length = 0;
    await prepareVideoDeployment(accountId, apiToken);
    expect(writes).toHaveLength(0);
  });

  it('fails if the source expiry is still missing after a successful PUT', async () => {
    const { writes, reads } = mockCloudflare({ persistLifecycle: false });
    await expect(prepareVideoDeployment(accountId, apiToken)).rejects.toThrow();
    expect(writes).toContainEqual(expect.objectContaining({ path: lifecycle }));
    expect(reads.filter((path) => path === lifecycle).length).toBeGreaterThanOrEqual(2);
  });

  it('stops on paused encoding without resuming the queue', async () => {
    const { responses, writes } = mockCloudflare();
    const queue = manifest.queues.consumers[0].queue;
    responses.set(`/queues?name=${queue}`, [{ queue_name: queue, settings: { delivery_paused: true } }]);
    await expect(prepareVideoDeployment(accountId, apiToken)).rejects.toThrow(/paused/);
    expect(writes.some(({ body }) => body.queue_name === queue)).toBe(false);
  });

  it.each([
    ['/r2/buckets/boardsesh-beta-sources/domains/custom', { domains: [{ domain: 'public.example', enabled: true }] }],
    ['/r2/buckets/boardsesh-beta-playback/domains/managed', { enabled: true }],
    ['/r2/buckets/boardsesh-beta-playback/domains/custom', {}],
    ['/r2/buckets/boardsesh-beta-sources/domains/managed', {}],
    [domainPath, [{ ...workerDomain, service: 'other' }]],
    [domainPath, [{ ...workerDomain, environment: 'staging' }]],
    [dnsPath, [{ name: hostname, type: 'CNAME' }]],
  ] as const)('refuses writes when %s is unsafe or unreadable', async (path, result) => {
    const { responses, writes, reads } = mockCloudflare();
    responses.set(path, result);
    await expect(prepareVideoDeployment(accountId, apiToken)).rejects.toThrow();
    expect(reads).toContain(path);
    expect(writes).toHaveLength(0);
  });

  it.each(['short', ' ' + serviceToken, serviceToken + '\n'])(
    'rejects malformed secrets before calling Cloudflare',
    async (invalidSecret) => {
      const { reads, probes } = mockCloudflare();
      await expect(verifyVideoDeployment(accountId, apiToken, invalidSecret)).rejects.toThrow();
      expect(reads).toHaveLength(0);
      expect(probes).toHaveLength(0);
    },
  );

  it('does not send the service token to a domain bound to another Worker', async () => {
    const { responses, probes, reads } = mockCloudflare();
    responses.set(domainPath, [{ ...workerDomain, service: 'other' }]);
    await expect(verifyVideoDeployment(accountId, apiToken, serviceToken)).rejects.toThrow();
    expect(reads).toContain(domainPath);
    expect(probes).toHaveLength(0);
  });

  it('stops before sending the service token if anonymous status succeeds', async () => {
    const { responses, probes } = mockCloudflare({ unsignedStatus: 200 });
    responses.set(domainPath, [workerDomain]);
    await expect(verifyVideoDeployment(accountId, apiToken, serviceToken)).rejects.toThrow();
    expect(probes.map((request) => request.headers.get('authorization'))).toEqual([null]);
  });

  it('rejects an unexpected authenticated status even with HTTP 200', async () => {
    const { responses, probes } = mockCloudflare({ videoStatus: 'ready' });
    responses.set(domainPath, [workerDomain]);
    await expect(verifyVideoDeployment(accountId, apiToken, serviceToken)).rejects.toThrow();
    expect(probes).toHaveLength(2);
  });

  it('probes the deployed Worker anonymously and with the service token, without following redirects', async () => {
    const { responses, probes, writes } = mockCloudflare();
    responses.set(domainPath, [workerDomain]);
    await verifyVideoDeployment(accountId, apiToken, serviceToken);
    expect(writes).toHaveLength(0);
    expect(probes.map((request) => request.headers.get('authorization'))).toEqual([null, `Bearer ${serviceToken}`]);
    for (const request of probes) {
      const url = new URL(request.url);
      expect(url.origin).toBe(manifest.vars.WORKER_ORIGIN);
      expect(url.pathname).toMatch(/^\/internal\/videos\/[a-f0-9-]{36}\/status$/);
      expect(request.method).toBe('POST');
      expect(request.redirect).toBe('error');
    }
  });
});
