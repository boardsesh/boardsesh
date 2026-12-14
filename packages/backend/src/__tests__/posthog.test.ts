import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test';
import { gzipSync } from 'node:zlib';
import { initCors } from '../handlers/cors';
import { handlePosthogProxy } from '../handlers/posthog';

type ProxyReq = Parameters<typeof handlePosthogProxy>[0];
type ProxyRes = Parameters<typeof handlePosthogProxy>[1];

type FakeReqOptions = {
  method: string;
  origin?: string;
  body?: string;
  bodyBytes?: Uint8Array;
  contentType?: string;
  contentEncoding?: string;
  forwardedFor?: string;
  remoteAddress?: string;
  userAgent?: string;
  country?: string;
  analyticsConsent?: string;
  cfConnectingIp?: string;
  originProof?: string;
};

function createFakeReq(options: FakeReqOptions): ProxyReq {
  const listeners: Record<string, Array<(arg?: unknown) => void>> = {};
  const headers: Record<string, string> = { host: 'ws.boardsesh.com' };
  if (options.origin) {
    headers.origin = options.origin;
  }
  if (options.contentType) {
    headers['content-type'] = options.contentType;
  }
  if (options.contentEncoding) {
    headers['content-encoding'] = options.contentEncoding;
  }
  if (options.forwardedFor) {
    headers['x-forwarded-for'] = options.forwardedFor;
  }
  if (options.userAgent) {
    headers['user-agent'] = options.userAgent;
  }
  if (options.country) {
    headers['cf-ipcountry'] = options.country;
  }
  if (options.analyticsConsent) {
    headers['x-boardsesh-analytics-consent'] = options.analyticsConsent;
  }
  if (options.cfConnectingIp) {
    headers['cf-connecting-ip'] = options.cfConnectingIp;
  }
  if (options.originProof) {
    headers['x-boardsesh-origin-proof'] = options.originProof;
  }

  const req = {
    method: options.method,
    headers,
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
    destroy: vi.fn(),
    on(event: string, cb: (arg?: unknown) => void) {
      (listeners[event] ??= []).push(cb);
      return req;
    },
  };

  // Emit the body once the handler has attached listeners. Use Uint8Array
  // (a Web standard global) so we don't need to import Node's Buffer here —
  // the handler concats with Buffer.concat which accepts ArrayBufferView.
  queueMicrotask(() => {
    const bytes = options.bodyBytes ?? (options.body !== undefined ? new TextEncoder().encode(options.body) : null);
    if (bytes) {
      listeners.data?.forEach((cb) => cb(bytes));
    }
    listeners.end?.forEach((cb) => cb());
  });

  return req as unknown as ProxyReq;
}

type FakeRes = {
  status: number | null;
  headers: Record<string, string>;
  body: string | null;
  setHeader: ReturnType<typeof vi.fn>;
  writeHead: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
  headersSent: boolean;
  asProxyRes: ProxyRes;
};

function createFakeRes(): FakeRes {
  const captured: Partial<FakeRes> = { status: null, headers: {}, body: null, headersSent: false };
  const target = {
    setHeader: vi.fn((key: string, value: string) => {
      captured.headers![key] = value;
    }),
    writeHead: vi.fn((status: number, headerMap?: Record<string, string>) => {
      captured.status = status;
      if (headerMap) {
        Object.assign(captured.headers!, headerMap);
      }
      captured.headersSent = true;
    }),
    end: vi.fn((chunk?: unknown) => {
      if (typeof chunk === 'string') {
        captured.body = chunk;
      } else if (chunk instanceof Uint8Array) {
        captured.body = new TextDecoder().decode(chunk);
      }
    }),
    get headersSent() {
      return captured.headersSent ?? false;
    },
  };
  return {
    get status() {
      return captured.status ?? null;
    },
    get headers() {
      return captured.headers ?? {};
    },
    get body() {
      return captured.body ?? null;
    },
    get headersSent() {
      return captured.headersSent ?? false;
    },
    setHeader: target.setHeader,
    writeHead: target.writeHead,
    end: target.end,
    asProxyRes: target as unknown as ProxyRes,
  };
}

function buildUrl(pathname: string, search = ''): URL {
  return new URL(`http://localhost:8080${pathname}${search}`);
}

describe('PostHog Proxy Handler', () => {
  const fetchMock = vi.fn();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    initCors('https://boardsesh.com');
    vi.stubEnv('POSTHOG_ORIGIN_PROOF_SECRET', 'test-origin-proof-secret-at-least-32-bytes');
    vi.stubEnv('POSTHOG_ORIGIN_PROOF_SECRET_NEXT', '');
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it('responds to OPTIONS preflight with CORS headers and no upstream call', async () => {
    const req = createFakeReq({ method: 'OPTIONS', origin: 'https://boardsesh.com' });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/i/v0/e/'));

    expect(res.status).toBe(200);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://boardsesh.com');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects GET ingestion requests with 405', async () => {
    const req = createFakeReq({ method: 'GET', origin: 'https://boardsesh.com' });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/i/v0/e/'));

    expect(res.status).toBe(405);
    expect(res.headers.Allow).toBe('POST, OPTIONS');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['/array/phc_publicProject/config', '/array/phc_publicProject/config/'])(
    'forwards public SDK configuration GET %s without visitor headers or a body',
    async (endpoint) => {
      fetchMock.mockResolvedValue(new Response('{"sessionRecording":false}', { status: 200 }));
      const req = createFakeReq({
        method: 'GET',
        origin: 'https://boardsesh.com',
        forwardedFor: '203.0.113.7',
        userAgent: 'Private browser agent',
      });
      const res = createFakeRes();
      await handlePosthogProxy(req, res.asProxyRes, buildUrl(`/api/posthog${endpoint}`, '?v=1'));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [upstreamUrl, options] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(upstreamUrl).toBe(`https://us.i.posthog.com${endpoint}?v=1`);
      expect(options.method).toBe('GET');
      expect(options.body).toBeUndefined();
      expect(options.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
      expect(res.status).toBe(200);
      expect(res.body).toBe('{"sessionRecording":false}');
    },
  );

  it.each([
    '/array/private-key/config',
    '/array/phc_publicProject/config/extra',
    '/array/phc_publicProject%2Fextra/config',
  ])('rejects GET outside the public configuration endpoint: %s', async (endpoint) => {
    const req = createFakeReq({ method: 'GET', origin: 'https://boardsesh.com' });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl(`/api/posthog${endpoint}`));
    expect(res.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards anonymous capture (no consent header) bytes, content-type and query string without visitor headers', async () => {
    fetchMock.mockResolvedValue(
      new Response('{"status":1}', { status: 200, headers: { 'content-type': 'application/json' } }),
    );

    const req = createFakeReq({
      method: 'POST',
      origin: 'https://boardsesh.com',
      body: '{"event":"test"}',
      contentType: 'application/json',
      forwardedFor: '203.0.113.7, 10.0.0.1',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
    });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/batch/', '?ip=1'));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const callArgs = fetchMock.mock.calls[0] as [string, RequestInit];
    const upstreamUrl = callArgs[0];
    const init = callArgs[1];
    expect(upstreamUrl).toBe('https://us.i.posthog.com/batch/?ip=1');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-Forwarded-For']).toBe('0.0.0.0');
    expect(headers['User-Agent']).toBeUndefined();
    // Body must be forwarded as bytes (the SDK may have gzipped it).
    expect(init.body).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(init.body as Uint8Array)).toBe('{"event":"test"}');
    // No Content-Encoding when the request didn't have one.
    expect(headers['Content-Encoding']).toBeUndefined();

    expect(res.status).toBe(200);
    expect(res.headers['Content-Type']).toBe('application/json');
    expect(res.body).toBe('{"status":1}');
  });

  it('forwards Content-Encoding so upstream can decompress gzipped batch payloads', async () => {
    fetchMock.mockResolvedValue(new Response('1', { status: 200 }));

    // Simulate the binary blob the SDK builds via CompressionStream — the
    // bytes themselves don't need to be valid gzip; the handler just forwards
    // them along with the Content-Encoding header.
    const gzippedBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]);
    const req = createFakeReq({
      method: 'POST',
      origin: 'https://boardsesh.com',
      bodyBytes: gzippedBytes,
      contentType: 'application/json',
      contentEncoding: 'gzip',
    });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/batch/'));

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Encoding']).toBe('gzip');
    expect(init.body).toBeInstanceOf(Uint8Array);
    const forwarded = init.body as Uint8Array;
    expect(Array.from(forwarded)).toEqual(Array.from(gzippedBytes));
  });

  it('does not expose socket.remoteAddress to PostHog for capture without the consent header', async () => {
    fetchMock.mockResolvedValue(new Response('1', { status: 200 }));

    const req = createFakeReq({
      method: 'POST',
      origin: 'https://boardsesh.com',
      body: '{}',
      remoteAddress: '198.51.100.4',
    });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/i/v0/e/'));

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-Forwarded-For']).toBe('0.0.0.0');
  });

  // Production: CGNAT socket, Cloudflare then public Railway hop in XFF.
  // Our own-zone proof authenticates CF-Connecting-IP independently of that chain.
  const viaEdge = {
    remoteAddress: '::ffff:100.64.0.4',
    forwardedFor: '172.64.209.4, 79.127.151.145',
    originProof: 'test-origin-proof-secret-at-least-32-bytes',
    cfConnectingIp: '203.0.113.7',
  };

  it.each(['/batch/', '/batch', '/e/', '/i/v0/e/', '/s/'])(
    'forwards the edge-reported visitor IP on consented capture to %s, never a caller-chosen hop or the User-Agent',
    async (endpoint) => {
      fetchMock.mockResolvedValue(new Response('1', { status: 200 }));
      const req = createFakeReq({
        method: 'POST',
        origin: 'https://boardsesh.com',
        body: '{"event":"Tick Logged"}',
        contentType: 'application/json',
        userAgent: 'Mozilla/5.0 (iPhone)',
        analyticsConsent: 'granted',
        ...viaEdge,
      });
      const res = createFakeRes();

      await handlePosthogProxy(req, res.asProxyRes, buildUrl(`/api/posthog${endpoint}`));

      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.7' });
      expect(new TextDecoder().decode(init.body as Uint8Array)).toBe('{"event":"Tick Logged"}');
    },
  );

  it.each([
    ['a Cloudflare socket peer reporting IPv6', '2606:4700::6810:85e5', undefined, '2001:db8::7', '2001:db8::7'],
    [
      'a Cloudflare socket peer reporting an IPv4-mapped address',
      '173.245.48.5',
      undefined,
      '::ffff:203.0.113.9',
      '203.0.113.9',
    ],
    ['a public non-Cloudflare peer with a forged edge header', '198.51.100.4', undefined, '203.0.113.7', undefined],
    ['a private peer whose last hop is not Cloudflare', '10.0.0.8', '203.0.113.7', '203.0.113.7', undefined],
    ['a private peer with no X-Forwarded-For', '10.0.0.8', undefined, '203.0.113.7', undefined],
    ['a trusted edge with no visitor header', '10.0.0.8', '203.0.113.7, 104.16.0.5', undefined, undefined],
    ['a trusted edge reporting a private address', '10.0.0.8', '104.16.0.5', '192.168.1.20', undefined],
    ['a trusted edge reporting carrier-grade NAT', '10.0.0.8', '104.16.0.5', '100.64.3.4', undefined],
    ['a trusted edge reporting loopback', '173.245.48.5', undefined, '127.0.0.1', undefined],
    [
      'a trusted edge reporting a hex IPv4-mapped private address',
      '173.245.48.5',
      undefined,
      '::ffff:c0a8:114',
      undefined,
    ],
    [
      'a trusted edge reporting a hex IPv4-mapped CGNAT address',
      '173.245.48.5',
      undefined,
      '::ffff:6440:304',
      undefined,
    ],
    ['a trusted edge reporting junk', '173.245.48.5', undefined, 'unknown', undefined],
  ])(
    'consented capture from %s forwards %s/%s/%s as %s',
    async (_label, remoteAddress, forwardedFor, cfConnectingIp, expected) => {
      fetchMock.mockResolvedValue(new Response('1', { status: 200 }));
      const req = createFakeReq({
        method: 'POST',
        body: '{}',
        remoteAddress,
        forwardedFor,
        cfConnectingIp,
        analyticsConsent: 'granted',
        originProof: expected ? 'test-origin-proof-secret-at-least-32-bytes' : undefined,
      });
      const res = createFakeRes();
      await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/batch/'));
      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect((init.headers as Record<string, string>)['X-Forwarded-For']).toBe(expected ?? '0.0.0.0');
    },
  );

  it.each(['denied', 'GRANTED', 'granted, granted'])(
    'strips the IP when the consent header is %j rather than exactly granted',
    async (analyticsConsent) => {
      fetchMock.mockResolvedValue(new Response('1', { status: 200 }));
      const req = createFakeReq({ method: 'POST', body: '{}', analyticsConsent, ...viaEdge });
      const res = createFakeRes();
      await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/batch/'));
      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
    },
  );

  it('strips the IP from consented-looking capture with no consent header (OTA health, kiosk)', async () => {
    fetchMock.mockResolvedValue(new Response('1', { status: 200 }));
    const req = createFakeReq({ method: 'POST', body: '{}', ...viaEdge });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/batch/'));
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
  });

  it.each(['/flags/', '/decide/'])('ignores the consent header on %s: flags never carry the IP', async (endpoint) => {
    fetchMock.mockResolvedValue(new Response('{"featureFlags":{}}', { status: 200 }));
    const req = createFakeReq({
      method: 'POST',
      body: '{"token":"project","distinct_id":"account"}',
      analyticsConsent: 'granted',
      ...viaEdge,
    });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl(`/api/posthog${endpoint}`));
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
  });

  it.each(['/flags//', '/api/surveys/', '/i/v1/logs', '/batch/extra', '/capture/'])(
    'ignores the consent header on non-capture path %s',
    async (endpoint) => {
      fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
      const req = createFakeReq({ method: 'POST', body: '{}', analyticsConsent: 'granted', ...viaEdge });
      const res = createFakeRes();
      await handlePosthogProxy(req, res.asProxyRes, buildUrl(`/api/posthog${endpoint}`));
      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect((init.headers as Record<string, string>)['X-Forwarded-For']).toBe('0.0.0.0');
    },
  );

  it('ignores the consent header on the public config request', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    const req = createFakeReq({ method: 'GET', analyticsConsent: 'granted', ...viaEdge });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/array/phc_publicProject/config'));
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
  });

  it.each(['/flags/', '/decide/'])('resolves %s without IP or browser identity headers', async (endpoint) => {
    fetchMock.mockResolvedValue(new Response('{"featureFlags":{}}', { status: 200 }));
    const req = createFakeReq({
      method: 'POST',
      origin: 'https://boardsesh.com',
      body: '{"token":"project","distinct_id":"ephemeral"}',
      forwardedFor: '203.0.113.7',
      remoteAddress: '198.51.100.4',
      userAgent: 'private-browser-agent',
    });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl(`/api/posthog${endpoint}`));

    expect(res.status).toBe(200);
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(request.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
    expect(new TextDecoder().decode(request.body as Uint8Array)).toContain('ephemeral');
  });

  it.each([
    { remoteAddress: '173.245.48.5', forwardedFor: undefined, country: 'AU', expected: 'AU' },
    { remoteAddress: '2400:cb00::123', forwardedFor: undefined, country: 'AU', expected: 'AU' },
    { remoteAddress: '::ffff:173.245.48.5', forwardedFor: undefined, country: 'AU', expected: 'AU' },
    { remoteAddress: '10.0.0.8', forwardedFor: '203.0.113.7, 104.16.0.5', country: 'AU', expected: 'AU' },
    { remoteAddress: 'fd00::1', forwardedFor: '203.0.113.7, 2606:4700::123', country: 'DE', expected: 'DE' },
    { remoteAddress: '10.0.0.8', forwardedFor: '104.16.0.5, 203.0.113.7', country: 'AU', expected: 'XX' },
    { remoteAddress: '198.51.100.4', forwardedFor: '104.16.0.5', country: 'AU', expected: 'XX' },
    { remoteAddress: '10.0.0.8', forwardedFor: '203.0.113.7', country: 'AU', expected: 'XX' },
    { remoteAddress: '173.245.48.5', forwardedFor: undefined, country: 'au', expected: 'XX' },
    { remoteAddress: '173.245.48.5', forwardedFor: undefined, country: 'AU, US', expected: 'XX' },
    { remoteAddress: '173.245.48.5', forwardedFor: undefined, country: undefined, expected: 'XX' },
  ])('uses only an edge-verified country: $remoteAddress / $forwardedFor / $country', async (region) => {
    fetchMock.mockResolvedValue(new Response('{"featureFlags":{}}', { status: 200 }));
    const req = createFakeReq({
      method: 'POST',
      ...region,
      body: JSON.stringify({
        token: 'project',
        distinct_id: 'account',
        ip: '203.0.113.7',
        $ip: '203.0.113.7',
        person_properties: {
          $os_name: 'Android',
          $app_version: '1.2',
          $geoip_country_code: 'AU',
          $geoip_city_name: 'Sydney',
          $initial_geoip_country_code: 'AU',
          $ip: '203.0.113.7',
        },
      }),
    });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/flags/', '?v=2'));
    expect(res.status).toBe(200);
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(request.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
    expect(JSON.parse(new TextDecoder().decode(request.body as Uint8Array))).toEqual({
      token: 'project',
      distinct_id: 'account',
      geoip_disable: true,
      person_properties: { $os_name: 'Android', $app_version: '1.2', $geoip_country_code: region.expected },
    });
  });

  it('enriches gzipped legacy decide requests without forwarding the encoding', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    const req = createFakeReq({
      method: 'POST',
      remoteAddress: '173.245.48.5',
      country: 'AU',
      bodyBytes: gzipSync('{"distinct_id":"account"}'),
      contentEncoding: 'gzip',
    });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/decide/'));
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(res.status).toBe(200);
    expect(request.headers).toEqual({ 'Content-Type': 'application/json', 'X-Forwarded-For': '0.0.0.0' });
    expect(JSON.parse(new TextDecoder().decode(request.body as Uint8Array))).toEqual({
      distinct_id: 'account',
      geoip_disable: true,
      person_properties: { $geoip_country_code: 'AU' },
    });
  });

  it.each(['not json', 'null', '[]'])('rejects malformed flag JSON %s before forwarding', async (body) => {
    const req = createFakeReq({ method: 'POST', body });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/flags/'));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('bounds decompressed flag payloads', async () => {
    const req = createFakeReq({
      method: 'POST',
      contentEncoding: 'gzip',
      bodyBytes: gzipSync(JSON.stringify({ padding: 'a'.repeat(64 * 1024) })),
    });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/flags/'));
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects invalid gzip before forwarding flag requests', async () => {
    const req = createFakeReq({ method: 'POST', contentEncoding: 'gzip', body: 'not gzip' });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/flags/'));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects unsupported flag compression before forwarding', async () => {
    const req = createFakeReq({ method: 'POST', contentEncoding: 'br', body: '{}' });
    const res = createFakeRes();
    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/flags/'));
    expect(res.status).toBe(415);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('omits User-Agent when the incoming request has none (avoids sending an empty UA)', async () => {
    fetchMock.mockResolvedValue(new Response('1', { status: 200 }));

    const req = createFakeReq({ method: 'POST', origin: 'https://boardsesh.com', body: '{}' });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/i/v0/e/'));

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)['User-Agent']).toBeUndefined();
  });

  it('returns 404 when the path is exactly the prefix (no upstream target)', async () => {
    const req = createFakeReq({ method: 'POST', origin: 'https://boardsesh.com', body: '{}' });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog'));

    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 413 when the body exceeds 64KB', async () => {
    const oversized = 'a'.repeat(64 * 1024 + 1);
    const req = createFakeReq({
      method: 'POST',
      origin: 'https://boardsesh.com',
      body: oversized,
    });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/i/v0/e/'));

    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('mirrors upstream non-2xx status and content-type back to the caller', async () => {
    fetchMock.mockResolvedValue(
      new Response('upstream blew up', { status: 503, headers: { 'content-type': 'text/plain' } }),
    );

    const req = createFakeReq({ method: 'POST', origin: 'https://boardsesh.com', body: '{}' });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/i/v0/e/'));

    expect(res.status).toBe(503);
    expect(res.headers['Content-Type']).toBe('text/plain');
    expect(res.body).toBe('upstream blew up');
  });

  it('returns 502 when the upstream fetch throws', async () => {
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const req = createFakeReq({ method: 'POST', origin: 'https://boardsesh.com', body: '{}' });
    const res = createFakeRes();

    await handlePosthogProxy(req, res.asProxyRes, buildUrl('/api/posthog/i/v0/e/'));

    expect(res.status).toBe(502);
    const payload = JSON.parse(res.body ?? '{}') as { error?: string };
    expect(payload.error).toBe('Upstream unavailable');
  });
});
