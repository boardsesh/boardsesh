import { describe, expect, it } from 'vitest';
import {
  BACKEND_DEFAULT_SAMPLE_RATE,
  BACKEND_TRACE_PROPAGATION_TARGETS,
  hasHttpRequest,
  isGraphqlWsOperation,
  isRedisDiagnosticRoot,
  isWebSocketUpgrade,
  resolveBackendRequestMethod,
  resolveBackendRequestPath,
  resolveBackendTracesSampleRate,
} from '../sentry-sampling';

describe('resolveBackendTracesSampleRate', () => {
  it('samples everything unlisted at 10%', () => {
    // Pinned as a literal, not compared against itself. The budget at the top
    // of sentry-sampling.ts only closes while this bucket stays small: solving
    // 0.01 + 0.09 * f_other <= 0.052 says it may cover at most ~46% of backend
    // traffic. Raising this number means re-deriving that, not editing a test.
    expect(BACKEND_DEFAULT_SAMPLE_RATE).toBe(0.1);
  });

  it('samples /graphql at 1%', () => {
    // 85% of 14.45M requests/month. At the default 10% this one path would be
    // ~5.8M spans/month on its own, twice the whole system budget.
    expect(resolveBackendTracesSampleRate({ name: 'POST /graphql' })).toBe(0.01);
  });

  it('samples /graphql at 1% EVEN WHEN the incoming trace was sampled', () => {
    // The regression that matters. Web SSR is a major source of POST /graphql
    // volume (Railway HTTP logs show clientUa: "node" hitting it at high rate)
    // and web samples at 25%. If this branch ever grows an
    // `inheritOrSampleWith(0.01)` — which is the shape Sentry's own docs push —
    // a quarter of SSR-driven GraphQL requests get recorded instead of 1%, and
    // the budget is wrong by an order of magnitude (~2.6M vs ~123k sampled
    // requests/month).
    expect(resolveBackendTracesSampleRate({ name: 'POST /graphql', parentSampled: true })).toBe(0.01);
    expect(
      resolveBackendTracesSampleRate({
        name: 'POST /graphql',
        parentSampled: true,
        attributes: { 'url.path': '/graphql', 'http.request.method': 'POST' },
        normalizedRequest: { url: 'https://ws.boardsesh.com/graphql', method: 'POST' },
      }),
    ).toBe(0.01);
  });

  it('ignores parentSampled on every other path too', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /health', parentSampled: true })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'GET /og/climb', parentSampled: true })).toBe(0.05);
    expect(resolveBackendTracesSampleRate({ name: 'GET /join/abc', parentSampled: false })).toBe(
      BACKEND_DEFAULT_SAMPLE_RATE,
    );
  });

  it('drops the health probes', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /health' })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'GET /health/db' })).toBe(0);
  });

  it('drops the board renderer', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /render/board' })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'GET /api/internal/board-render' })).toBe(0);
  });

  it('drops the PostHog proxy', () => {
    expect(resolveBackendTracesSampleRate({ name: 'POST /api/posthog/e' })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'POST /api/posthog/batch/' })).toBe(0);

    // The prefix carries a trailing slash so it claims exactly what the router
    // claims (`pathname.startsWith('/api/posthog/')` in server.ts) and no more.
    // Without it, any future route merely beginning with those characters would
    // be zero-rated by accident and disappear from tracing with no error.
    expect(resolveBackendTracesSampleRate({ name: 'POST /api/posthog-preferences' })).toBe(BACKEND_DEFAULT_SAMPLE_RATE);
  });

  it('drops static object-storage reads', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /static/avatars/abc.webp' })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'GET /static/gym-logos/xyz.png' })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'GET /static/beta-link-thumbnails/1.jpg' })).toBe(0);
  });

  it('drops a WebSocket upgrade, which shares the /graphql path', () => {
    // graphql-ws is mounted on /graphql (websocket/setup.ts), so only the
    // headers distinguish a handshake from a query. A connection that lives for
    // a whole session has no duration worth recording.
    expect(
      resolveBackendTracesSampleRate({
        name: 'GET /graphql',
        normalizedRequest: { url: '/graphql', method: 'GET', headers: { upgrade: 'websocket' } },
      }),
    ).toBe(0);
    expect(
      resolveBackendTracesSampleRate({
        name: 'GET /graphql',
        normalizedRequest: { url: '/graphql', method: 'GET', headers: { connection: 'Upgrade' } },
      }),
    ).toBe(0);
  });

  it.each(['/og/playlist', '/og/session', '/og/profile', '/og/profile-recap', '/og/setter', '/og/place'])(
    'samples the family card route %s at 5%%',
    (path) => {
      expect(resolveBackendTracesSampleRate({ name: `GET ${path}` })).toBe(0.05);
      expect(
        resolveBackendTracesSampleRate({ name: `GET ${path}`, normalizedRequest: { url: `${path}?uuid=abc` } }),
      ).toBe(0.05);
      expect(resolveBackendTracesSampleRate({ name: `GET ${path}/nested` })).toBe(0.1);
    },
  );

  it('samples the recap share page summary like the card it describes', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /og/profile-recap/summary' })).toBe(0.05);
  });

  it('samples /og/climb at 5%', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /og/climb' })).toBe(0.05);
    expect(
      resolveBackendTracesSampleRate({ name: 'GET /og/climb', normalizedRequest: { url: '/og/climb?uuid=abc' } }),
    ).toBe(0.05);
  });

  it('samples everything else at 10%', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /join/xyz' })).toBe(BACKEND_DEFAULT_SAMPLE_RATE);
    expect(resolveBackendTracesSampleRate({ name: 'GET /integrations/strava' })).toBe(BACKEND_DEFAULT_SAMPLE_RATE);
  });

  it('does not confuse a path that merely starts with a zeroed one', () => {
    expect(resolveBackendTracesSampleRate({ name: 'GET /healthz' })).toBe(BACKEND_DEFAULT_SAMPLE_RATE);
    expect(resolveBackendTracesSampleRate({ name: 'GET /render/boards' })).toBe(BACKEND_DEFAULT_SAMPLE_RATE);
    expect(resolveBackendTracesSampleRate({ name: 'POST /graphqlx' })).toBe(BACKEND_DEFAULT_SAMPLE_RATE);
  });

  it('reads the path from span attributes when the name is not method-prefixed', () => {
    // httpServerSpansIntegration sets url.path; it is the most reliable source.
    expect(resolveBackendTracesSampleRate({ name: 'anonymous span', attributes: { 'url.path': '/graphql' } })).toBe(
      0.01,
    );
  });
});

describe('resolveBackendTracesSampleRate: root spans with no HTTP request', () => {
  // Measured over 14 days: ~1.0M stored db.redis ROOT spans from background
  // loops, all sampled at the 10% default because they carry no URL or method.
  const redisDiagnosticAttributes = {
    'sentry.origin': 'auto.db.redis.diagnostic_channel',
    // inferSpanData overwrites 'db.redis' with 'db' before the sampler runs.
    'sentry.op': 'db',
    'db.system.name': 'redis',
  };

  it('drops a background redis root span', () => {
    expect(resolveBackendTracesSampleRate({ name: 'redis-xreadgroup', attributes: redisDiagnosticAttributes })).toBe(0);
    expect(
      resolveBackendTracesSampleRate({
        name: 'redis-eval',
        attributes: { ...redisDiagnosticAttributes, 'db.query.text': 'eval ? ? ?' },
      }),
    ).toBe(0);
  });

  it('drops a redis root by origin even if its name ever looks like an HTTP span', () => {
    // A rename must not reopen the leak: the origin alone is enough.
    expect(resolveBackendTracesSampleRate({ name: 'GET session:abc', attributes: redisDiagnosticAttributes })).toBe(0);
  });

  it('drops a redis root identified only by db.system.name', () => {
    expect(resolveBackendTracesSampleRate({ name: 'redis-scan', attributes: { 'db.system.name': 'redis' } })).toBe(0);
  });

  it('drops graphql.parse and graphql.validate roots', () => {
    expect(resolveBackendTracesSampleRate({ name: 'graphql.parse' })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'graphql.validate' })).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'graphql.parse', parentSampled: true })).toBe(0);
  });

  it('drops a root span with nothing recognisable at all', () => {
    // This used to fail open at 10%. It no longer does: every backend HTTP
    // server span carries url.path and a method, so an empty context is
    // background work, and background work was the ~1M-span leak.
    expect(resolveBackendTracesSampleRate({})).toBe(0);
    expect(resolveBackendTracesSampleRate({ name: 'some timer tick' })).toBe(0);
  });

  it('samples a graphql-ws operation by the name it has when the sampler runs', () => {
    // graphql 16 + @sentry/node's vendored GraphQLInstrumentation: the execute
    // span starts as `graphql.execute` and is renamed only after sampling.
    expect(
      resolveBackendTracesSampleRate({
        name: 'graphql.execute',
        attributes: { 'sentry.origin': 'auto.graphql.otel.graphql' },
      }),
    ).toBe(0.01);
    expect(resolveBackendTracesSampleRate({ name: 'graphql.execute' })).toBe(0.01);
    // graphql 17 diagnostics channel: named by operation at start.
    expect(resolveBackendTracesSampleRate({ name: 'subscription BoardNowPlaying' })).toBe(0.01);
    expect(resolveBackendTracesSampleRate({ name: 'query' })).toBe(0.01);
  });

  it('samples graphql-ws operations at the HTTP GraphQL rate', () => {
    expect(resolveBackendTracesSampleRate({ name: 'mutation ReportBoardClimb (mutation ReportBoardClimb)' })).toBe(
      0.01,
    );
    expect(resolveBackendTracesSampleRate({ name: 'query BoardConnection (query BoardConnection)' })).toBe(0.01);
    expect(
      resolveBackendTracesSampleRate({ name: 'subscription BoardNowPlaying (subscription BoardNowPlaying)' }),
    ).toBe(0.01);
  });

  it('ignores parentSampled on graphql-ws operations too', () => {
    expect(
      resolveBackendTracesSampleRate({
        name: 'mutation ReportBoardClimb (mutation ReportBoardClimb)',
        parentSampled: true,
      }),
    ).toBe(0.01);
  });

  it('does not treat a name that merely contains "query" as a graphql-ws operation', () => {
    expect(isGraphqlWsOperation('queryBoards')).toBe(false);
    expect(isGraphqlWsOperation('subscriptions cleanup')).toBe(false);
    expect(isGraphqlWsOperation('graphql.executeSomething')).toBe(false);
    expect(isGraphqlWsOperation(undefined)).toBe(false);
  });

  it('still treats a request with only a URL, or only a method, as HTTP', () => {
    expect(hasHttpRequest({ name: 'anonymous span', attributes: { 'url.path': '/graphql' } })).toBe(true);
    expect(hasHttpRequest({ name: 'anonymous span', attributes: { 'http.url': 'http://host/og/climb' } })).toBe(true);
    expect(hasHttpRequest({ name: 'anonymous span', normalizedRequest: { url: '/join/abc' } })).toBe(true);
    expect(hasHttpRequest({ name: 'anonymous span', attributes: { 'http.request.method': 'GET' } })).toBe(true);
    expect(hasHttpRequest({ name: 'GET /join/abc' })).toBe(true);
    expect(hasHttpRequest({ name: 'redis-hget' })).toBe(false);
  });

  it('does not zero an HTTP request that carries a redis attribute', () => {
    expect(
      isRedisDiagnosticRoot({
        name: 'GET /join/abc',
        attributes: { 'db.system.name': 'redis', 'url.path': '/join/abc' },
      }),
    ).toBe(false);
  });
});

describe('resolveBackendTracesSampleRate: requests the dispatcher refuses', () => {
  // The shapes httpServerSpansIntegration really produces: `http.url` joins
  // X-Forwarded-Host or Host to the target unless the target starts with "http".
  const sampled = (httpUrl: string, headers: Record<string, string> = {}) => ({
    name: 'GET /',
    attributes: { 'http.url': httpUrl, 'http.method': 'GET', 'url.path': '/' },
    normalizedRequest: { url: httpUrl, method: 'GET', headers },
  });

  it.each([
    ['a scheme-relative target', 'http://localhost//', { host: 'localhost' }],
    ['a backslash target', 'http://localhost/\\', { host: 'localhost' }],
    [
      'a target behind a forwarded host',
      'https://proxy.example//',
      { host: 'internal', 'x-forwarded-host': 'proxy.example' },
    ],
    ['a junk forwarded scheme', 'junk://localhost//', { host: 'localhost', 'x-forwarded-proto': 'junk' }],
    ['a bad port in the Host', 'http://x:abc/nope', { host: 'x:abc' }],
    ['an unbracketed IPv6 Host', 'http://::1/nope', { host: '::1' }],
    ['an absolute-form target with a bad authority', 'http://[', { host: 'localhost' }],
    ['an absolute-form target naming the Host, invalid whole', 'http://localhost[/', { host: 'localhost' }],
    ['no Host and a scheme-relative target', '//', {}],
  ])('never records %s', (_label, httpUrl, headers) => {
    expect(resolveBackendTracesSampleRate(sampled(httpUrl, headers))).toBe(0);
  });

  // Both URLs parse by themselves, so only the Host attribute can reveal the refusal.
  it.each([
    ['a relative target under a bad Host', '/nope', 'x:abc'],
    ['a scheme-relative target', 'http://localhost//', 'localhost'],
  ])('reads the Host from the span attribute for %s', (_label, httpUrl, host) => {
    expect(
      resolveBackendTracesSampleRate({
        name: 'GET /nope',
        attributes: { 'http.url': httpUrl, 'http.host': host, 'http.method': 'GET' },
      }),
    ).toBe(0);
  });

  it.each([
    ['an ordinary request', 'https://ws.boardsesh.com/join/abc', { host: 'ws.boardsesh.com' }],
    [
      'a request behind a forwarded host',
      'https://ws.boardsesh.com/join/abc',
      { host: 'internal:8080', 'x-forwarded-host': 'ws.boardsesh.com' },
    ],
    ['a bracketed IPv6 Host', 'http://[fd12::1]:8080/join/abc', { host: '[fd12::1]:8080' }],
    ['a valid absolute-form target', 'http://example.com/join/abc', { host: 'localhost' }],
    ['an empty Host', 'http://localhost/join/abc', { host: '' }],
    ['a request with no headers in the context', 'https://ws.boardsesh.com/join/abc', {}],
  ])('keeps the default rate for %s', (_label, httpUrl, headers) => {
    expect(
      resolveBackendTracesSampleRate({
        ...sampled(httpUrl, headers),
        attributes: { 'http.url': httpUrl, 'http.method': 'GET' },
      }),
    ).toBe(BACKEND_DEFAULT_SAMPLE_RATE);
  });
});

describe('resolveBackendRequestPath / resolveBackendRequestMethod', () => {
  it('prefers url.path over everything else', () => {
    expect(
      resolveBackendRequestPath({
        name: 'POST /wrong',
        attributes: { 'url.path': '/graphql' },
        normalizedRequest: { url: '/also-wrong' },
      }),
    ).toBe('/graphql');
  });

  it('falls back to http.url, then normalizedRequest.url, then the span name', () => {
    expect(resolveBackendRequestPath({ attributes: { 'http.url': 'https://ws.boardsesh.com/og/climb?uuid=a' } })).toBe(
      '/og/climb',
    );
    expect(resolveBackendRequestPath({ normalizedRequest: { url: '/health/db' } })).toBe('/health/db');
    expect(resolveBackendRequestPath({ name: 'GET /health' })).toBe('/health');
    expect(resolveBackendRequestPath({})).toBe('');
  });

  it('resolves the method from attributes, the normalized request, or the span name', () => {
    expect(resolveBackendRequestMethod({ attributes: { 'http.request.method': 'post' } })).toBe('POST');
    expect(resolveBackendRequestMethod({ attributes: { 'http.method': 'delete' } })).toBe('DELETE');
    expect(resolveBackendRequestMethod({ normalizedRequest: { method: 'patch' } })).toBe('PATCH');
    expect(resolveBackendRequestMethod({ name: 'GET /health' })).toBe('GET');
    expect(resolveBackendRequestMethod({ name: 'some custom span' })).toBe('');
  });
});

describe('isWebSocketUpgrade', () => {
  it('recognises both header spellings, case-insensitively', () => {
    expect(isWebSocketUpgrade({ normalizedRequest: { headers: { upgrade: 'WebSocket' } } })).toBe(true);
    expect(isWebSocketUpgrade({ normalizedRequest: { headers: { connection: 'keep-alive, Upgrade' } } })).toBe(true);
  });

  it('is false for a plain request', () => {
    expect(isWebSocketUpgrade({ normalizedRequest: { headers: { connection: 'keep-alive' } } })).toBe(false);
    expect(isWebSocketUpgrade({ normalizedRequest: {} })).toBe(false);
    expect(isWebSocketUpgrade({})).toBe(false);
  });
});

describe('BACKEND_TRACE_PROPAGATION_TARGETS', () => {
  it('is set at all, because Node defaults to propagating everywhere', () => {
    // Unset means shouldPropagateTraceForUrl returns true for every URL, which
    // would send sentry-trace/baggage to Aurora, Instagram, TikTok and Tigris.
    expect(BACKEND_TRACE_PROPAGATION_TARGETS.length).toBeGreaterThan(0);
  });

  it('covers our own host and relative paths only', () => {
    expect(BACKEND_TRACE_PROPAGATION_TARGETS).toContain('www.boardsesh.com');

    const relativePathPattern = BACKEND_TRACE_PROPAGATION_TARGETS.find(
      (target): target is RegExp => target instanceof RegExp,
    );
    expect(relativePathPattern?.test('/graphql')).toBe(true);

    for (const host of ['kilterboardapp.com', 'tensionboardapp2.com', 'www.instagram.com', 'www.tiktok.com']) {
      expect(BACKEND_TRACE_PROPAGATION_TARGETS).not.toContain(host);
    }
  });
});
