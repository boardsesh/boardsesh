import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@boardsesh/i18n';
import type { RailwayTaggableEvent } from '../sentry-tracing';
import type { WebIgnoredSpanPattern } from '../sentry-tracing';
import {
  CLIMB_VIEW_TRACES_SAMPLE_RATE,
  redactSensitiveSpanUrls,
  resolveSampledRequestMethod,
  resolveSampledRequestPath,
  stripSensitiveQueryString,
  tagRailwayRequestId,
  WEB_IGNORED_SPANS,
  WEB_SERVER_TRACES_SAMPLE_RATE,
  WEB_TRACE_PROPAGATION_TARGETS,
  resolveWebTracesSampleRate,
} from '../sentry-tracing';

describe('resolveWebTracesSampleRate', () => {
  it('samples web server transactions at 25%', () => {
    // Pinned as a literal, not compared against itself. The number is an input
    // to the span budget in the constant's doc comment (~53,000 spans/month
    // against a <= 3M system ceiling); changing it here should mean re-deriving
    // that arithmetic, not editing a test to match.
    expect(WEB_SERVER_TRACES_SAMPLE_RATE).toBe(0.25);
  });

  it('drops POST /monitoring, the Sentry tunnel', () => {
    // next.config.mjs sets `tunnelRoute: '/monitoring'`, so every browser
    // envelope arrives as a Next route handler POST. Sampling it would roughly
    // double server span volume with traces of Sentry reporting to Sentry, and
    // put a route nobody navigates to at the top of the p75-by-route table.
    expect(resolveWebTracesSampleRate({ name: 'POST /monitoring' })).toBe(0);
    expect(resolveWebTracesSampleRate({ name: 'POST /monitoring', method: 'POST', url: '/monitoring?o=123' })).toBe(0);
  });

  it('drops the health probe', () => {
    expect(resolveWebTracesSampleRate({ name: 'GET /api/health' })).toBe(0);
    expect(resolveWebTracesSampleRate({ name: 'GET /api/health/db' })).toBe(0);
  });

  it('samples an ordinary route at the default rate', () => {
    expect(resolveWebTracesSampleRate({ name: 'GET /gyms/london' })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
    expect(resolveWebTracesSampleRate({ name: 'GET /api/v1/climbs' })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
  });

  it('does not confuse a route that merely starts with a zeroed path', () => {
    // `/monitoring-preferences` and `/api/healthcheck` are not the tunnel and
    // not the probe. A `startsWith` on the bare path would swallow both — and
    // the POST case is the one that catches it, since the tunnel rule only
    // fires for POST in the first place.
    expect(resolveWebTracesSampleRate({ name: 'POST /monitoring-preferences' })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
    expect(resolveWebTracesSampleRate({ name: 'GET /monitoring-preferences' })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
    expect(resolveWebTracesSampleRate({ name: 'GET /api/healthcheck' })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
  });

  it('samples rather than drops when the context carries nothing recognisable', () => {
    // Failing open matters: a sampler that returned 0 for an unparseable
    // context would take tracing dark without any error to notice.
    expect(resolveWebTracesSampleRate({})).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
  });

  it('reads the path from a full URL when the span name has none', () => {
    expect(resolveWebTracesSampleRate({ name: 'middleware', url: 'https://www.boardsesh.com/api/health' })).toBe(0);
  });
});

describe('resolveWebTracesSampleRate: climb view', () => {
  const climbViewPath =
    '/moonboard/2016/standard-11x18-grid/original-school-holds_hold-set-b_hold-set-a/40/view/skyline-7804be6e-1b2c-4d5e-8f90-123456789abc';

  it('rations the climb view to 5%', () => {
    // Pinned as a literal. The climb view stored 2.89M spans in 14 days at
    // 25%, half of everything the org stored; see the budget comment.
    expect(CLIMB_VIEW_TRACES_SAMPLE_RATE).toBe(0.05);
    expect(resolveWebTracesSampleRate({ name: `GET ${climbViewPath}` })).toBe(CLIMB_VIEW_TRACES_SAMPLE_RATE);
  });

  it('rations the middleware transaction for the same request', () => {
    // The edge config samples `middleware GET` from the request URL, so the
    // middleware span must land at the same rate as the page.
    expect(
      resolveWebTracesSampleRate({
        name: 'middleware GET',
        method: 'GET',
        url: `https://www.boardsesh.com${climbViewPath}?utm_source=share`,
      }),
    ).toBe(CLIMB_VIEW_TRACES_SAMPLE_RATE);
  });

  it('handles locale prefixes and a trailing slash', () => {
    expect(resolveWebTracesSampleRate({ name: `GET /es${climbViewPath}` })).toBe(CLIMB_VIEW_TRACES_SAMPLE_RATE);
    expect(resolveWebTracesSampleRate({ name: `GET /fr${climbViewPath}` })).toBe(CLIMB_VIEW_TRACES_SAMPLE_RATE);
    expect(resolveWebTracesSampleRate({ name: `GET /de${climbViewPath}/` })).toBe(CLIMB_VIEW_TRACES_SAMPLE_RATE);
    expect(resolveWebTracesSampleRate({ name: 'GET /kilter/1/10/1,20/40/view/abc123' })).toBe(
      CLIMB_VIEW_TRACES_SAMPLE_RATE,
    );
  });

  it('leaves /play and other seven-segment paths at the default rate', () => {
    expect(resolveWebTracesSampleRate({ name: 'GET /kilter/1/10/1,20/40/play/abc123' })).toBe(
      WEB_SERVER_TRACES_SAMPLE_RATE,
    );
    expect(resolveWebTracesSampleRate({ name: 'GET /a/b/c/d/e/f/g' })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
    // `view` in the wrong position, or with extra segments after the climb.
    expect(resolveWebTracesSampleRate({ name: 'GET /kilter/1/10/1,20/view/abc123' })).toBe(
      WEB_SERVER_TRACES_SAMPLE_RATE,
    );
    expect(resolveWebTracesSampleRate({ name: 'GET /kilter/1/10/1,20/40/view/abc123/beta' })).toBe(
      WEB_SERVER_TRACES_SAMPLE_RATE,
    );
    // The board list under the same prefix.
    expect(resolveWebTracesSampleRate({ name: 'GET /kilter/1/10/1,20/40/list' })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
  });
});

describe('resolveWebTracesSampleRate: named-board climb view', () => {
  const climbViewPath = '/b/our-gym-moonboard/40/view/skyline-7804be6e-1b2c-4d5e-8f90-123456789abc';

  it.each(SUPPORTED_LOCALES)('rations server and middleware requests in %s to 5%%', (locale) => {
    const localizedPath = locale === DEFAULT_LOCALE ? climbViewPath : `/${locale}${climbViewPath}`;

    expect(resolveWebTracesSampleRate({ name: `GET ${localizedPath}` })).toBe(0.05);
    expect(resolveWebTracesSampleRate({ name: `GET ${localizedPath}/?utm_source=share` })).toBe(0.05);
    expect(
      resolveWebTracesSampleRate({
        name: 'middleware GET',
        method: 'GET',
        url: `https://www.boardsesh.com${localizedPath}/?utm_source=share`,
      }),
    ).toBe(0.05);
  });

  it.each([
    '/b/our-gym-moonboard/40/list',
    '/b/our-gym-moonboard/40/play/skyline',
    '/api/b/our-gym-moonboard/40/view/skyline',
    '/boards/our-gym-moonboard/40/view/skyline',
    '/b/our-gym-moonboard/view/skyline',
    '/b/our-gym-moonboard/40/view',
    '/b/our-gym-moonboard/40/view/skyline/beta',
    '/b/our-gym-moonboard/40/view/skyline//',
    '/es/b/our-gym-moonboard/40/list',
    '/unknown-locale/b/our-gym-moonboard/40/view/skyline',
  ])('keeps unrelated or malformed route %s at the default rate', (path) => {
    expect(resolveWebTracesSampleRate({ name: `GET ${path}` })).toBe(WEB_SERVER_TRACES_SAMPLE_RATE);
  });
});

/**
 * Test double for @sentry/core's `shouldIgnoreSpan`, which @sentry/nextjs does
 * not re-export (and web doesn't depend on @sentry/core directly). Mirrors
 * `isMatchingPattern` with its default `requireExactStringMatch = false`: a
 * string pattern matches as a SUBSTRING, a RegExp is tested as-is, and an
 * object pattern needs every given field to match.
 */
function matchesSdkPattern(value: string | undefined, pattern: string | RegExp): boolean {
  if (value === undefined) {
    return false;
  }
  return typeof pattern === 'string' ? value.includes(pattern) : pattern.test(value);
}

function isIgnoredBySdk(span: { name: string; op?: string }, patterns: WebIgnoredSpanPattern[]): boolean {
  return patterns.some((pattern) => {
    if (typeof pattern === 'string' || pattern instanceof RegExp) {
      return matchesSdkPattern(span.name, pattern);
    }
    const nameMatches = pattern.name ? matchesSdkPattern(span.name, pattern.name) : true;
    return nameMatches && matchesSdkPattern(span.op, pattern.op);
  });
}

describe('WEB_IGNORED_SPANS', () => {
  it('drops the Next.js App Router internals by name, whatever their op', () => {
    // Their op is undefined (Sentry displays it as `default`), so name is the only handle.
    const nextInternalSpanNames = [
      'generateMetadata /[board_name]/[layout_id]/[size_id]/[set_ids]/[angle]/view/[climb_uuid]',
      'resolve page components',
      'start response',
      'build component tree',
      'render route (app) /[board_name]/[layout_id]/[size_id]/[set_ids]/[angle]/view/[climb_uuid]',
      'NextNodeServer.clientComponentLoading',
    ];
    for (const spanName of nextInternalSpanNames) {
      expect(isIgnoredBySdk({ name: spanName }, WEB_IGNORED_SPANS), spanName).toBe(true);
    }
  });

  it('drops graphql.parse and graphql.validate', () => {
    expect(isIgnoredBySdk({ name: 'graphql.parse', op: 'graphql.parse' }, WEB_IGNORED_SPANS)).toBe(true);
    expect(isIgnoredBySdk({ name: 'graphql.validate' }, WEB_IGNORED_SPANS)).toBe(true);
  });

  it('drops the tunnel forwarding an envelope to Sentry', () => {
    expect(
      isIgnoredBySdk(
        {
          name: 'POST https://o4510644927660032.ingest.us.sentry.io/api/4510644930150400/envelope/',
          op: 'http.client',
        },
        WEB_IGNORED_SPANS,
      ),
    ).toBe(true);
  });

  it('keeps outbound calls to the backend and other APIs', () => {
    // The "outbound API by hostname" view depends on these.
    expect(
      isIgnoredBySdk(
        { name: 'POST http://boardsesh-backend.railway.internal:8080/graphql', op: 'http.client' },
        WEB_IGNORED_SPANS,
      ),
    ).toBe(false);
    expect(
      isIgnoredBySdk({ name: 'GET https://www.boardsesh.com/api/v1/climbs', op: 'http.client' }, WEB_IGNORED_SPANS),
    ).toBe(false);
  });

  it('keeps the root request span and spans that merely mention an ignored name', () => {
    expect(isIgnoredBySdk({ name: 'GET /kilter/1/10/1,20/40/view/abc', op: 'http.server' }, WEB_IGNORED_SPANS)).toBe(
      false,
    );
    // Anchored patterns: a substring string entry would have matched these.
    expect(isIgnoredBySdk({ name: 'db: start response cache warm' }, WEB_IGNORED_SPANS)).toBe(false);
    expect(isIgnoredBySdk({ name: 'graphql.parse.cached' }, WEB_IGNORED_SPANS)).toBe(false);
    // An envelope path that is not an http.client span is not the tunnel forward.
    expect(isIgnoredBySdk({ name: 'POST /api/1/envelope/', op: 'http.server' }, WEB_IGNORED_SPANS)).toBe(false);
  });

  it('uses only anchored RegExps or op-scoped filters, never bare substring strings', () => {
    // Bare strings match as substrings in the SDK, which would silently drop
    // any future span that happens to contain the text.
    for (const pattern of WEB_IGNORED_SPANS) {
      if (typeof pattern === 'string') {
        throw new Error(`bare string pattern: ${pattern}`);
      }
      if (pattern instanceof RegExp) {
        expect(pattern.source.startsWith('^'), pattern.source).toBe(true);
      } else {
        expect(pattern.op).toBeTruthy();
      }
    }
  });
});

describe('resolveSampledRequestPath / resolveSampledRequestMethod', () => {
  it('splits a Sentry server span name into method and path', () => {
    expect(resolveSampledRequestPath({ name: 'POST /monitoring' })).toBe('/monitoring');
    expect(resolveSampledRequestMethod({ name: 'POST /monitoring' })).toBe('POST');
  });

  it('strips the query string from a URL', () => {
    expect(resolveSampledRequestPath({ url: '/api/health?probe=railway' })).toBe('/api/health');
    expect(resolveSampledRequestPath({ url: 'https://www.boardsesh.com/gyms?page=2' })).toBe('/gyms');
  });

  it('leaves a name that is not method-prefixed alone', () => {
    expect(resolveSampledRequestPath({ name: '/some/custom/span' })).toBe('/some/custom/span');
    expect(resolveSampledRequestMethod({ name: '/some/custom/span' })).toBe('');
  });
});

describe('WEB_TRACE_PROPAGATION_TARGETS', () => {
  it('is set at all, because Node defaults to propagating everywhere', () => {
    // shouldPropagateTraceForUrl in @sentry/core returns `true` for every URL
    // when the option is falsy, and @sentry/node supplies no default. An empty
    // or missing list would ship sentry-trace/baggage to the Aurora APIs and
    // the OAuth endpoints.
    expect(WEB_TRACE_PROPAGATION_TARGETS.length).toBeGreaterThan(0);
  });

  it('covers our own hosts and relative paths, and nothing third-party', () => {
    expect(WEB_TRACE_PROPAGATION_TARGETS).toContain('ws.boardsesh.com');
    expect(WEB_TRACE_PROPAGATION_TARGETS).toContain('www.boardsesh.com');

    const relativePathPattern = WEB_TRACE_PROPAGATION_TARGETS.find(
      (target): target is RegExp => target instanceof RegExp,
    );
    expect(relativePathPattern?.test('/api/v1/climbs')).toBe(true);

    const thirdPartyHosts = ['kilterboardapp.com', 'tensionboardapp2.com', 'accounts.google.com'];
    for (const host of thirdPartyHosts) {
      expect(WEB_TRACE_PROPAGATION_TARGETS).not.toContain(host);
    }
  });
});

describe('redactSensitiveSpanUrls', () => {
  it('drops a signed climb video link from a resource span’s name and URL', () => {
    const signedPath = 'play/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/7/1767052800000/' + 'ab'.repeat(32) + '/poster.jpg';
    const span = {
      description: `https://beta.example.net/${signedPath}`,
      data: {
        'url.full': `https://beta.example.net/${signedPath}`,
        'http.url': `https://beta.example.net/${signedPath}`,
      },
    };
    const redacted = redactSensitiveSpanUrls(span);
    const kept = 'https://beta.example.net/play/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/[redacted]';
    expect(redacted.description).toBe(kept);
    expect(redacted.data['url.full']).toBe(kept);
    expect(redacted.data['http.url']).toBe(kept);
  });

  it('strips the OAuth code and state from a NextAuth callback span', () => {
    const span = {
      data: {
        'http.url': 'https://www.boardsesh.com/api/auth/callback/google?code=4/0AY0e-abc&state=xyz789',
        'url.full': 'https://www.boardsesh.com/api/auth/callback/google?code=4/0AY0e-abc&state=xyz789',
        'http.method': 'GET',
      },
    };

    const redacted = redactSensitiveSpanUrls(span);

    expect(redacted.data['http.url']).toBe('https://www.boardsesh.com/api/auth/callback/google');
    expect(redacted.data['url.full']).toBe('https://www.boardsesh.com/api/auth/callback/google');
    expect(String(redacted.data['http.url'])).not.toContain('code=');
    expect(String(redacted.data['url.full'])).not.toContain('state=');
    expect(redacted.data['http.method']).toBe('GET');
  });

  it('strips a session identifier from any path', () => {
    const span = { data: { 'url.full': 'https://www.boardsesh.com/join?session=abc123&board=kilter' } };

    expect(redactSensitiveSpanUrls(span).data['url.full']).toBe('https://www.boardsesh.com/join');
  });

  it("strips a home board share link's token, and a sign-in page carrying it back", () => {
    const token = 'Ab3_dE-fGhIjKlMnOpQrSt';
    const shareLink = { data: { 'url.full': `https://www.boardsesh.com/b/the-garage?invite=${token}` } };
    const signIn = {
      data: {
        'http.url': `https://www.boardsesh.com/auth/login?callbackUrl=${encodeURIComponent(`/b/the-garage?invite=${token}`)}`,
      },
    };

    expect(redactSensitiveSpanUrls(shareLink).data['url.full']).toBe('https://www.boardsesh.com/b/the-garage');
    expect(redactSensitiveSpanUrls(signIn).data['http.url']).toBe('https://www.boardsesh.com/auth/login');
  });

  it("strips an unlisted wall's uuid, and a sign-in page carrying it back", () => {
    const wallUuid = '3f2b8c1e-4d5a-4b6c-9e7f-0a1b2c3d4e5f';
    const shareLink = { data: { 'url.full': `https://www.boardsesh.com/b/the-garage/40/list?wall=${wallUuid}` } };
    const signIn = {
      data: {
        'http.url': `https://www.boardsesh.com/auth/login?callbackUrl=${encodeURIComponent(`/b/the-garage?wall=${wallUuid}`)}`,
      },
    };

    expect(redactSensitiveSpanUrls(shareLink).data['url.full']).toBe('https://www.boardsesh.com/b/the-garage/40/list');
    expect(redactSensitiveSpanUrls(signIn).data['http.url']).toBe('https://www.boardsesh.com/auth/login');
  });

  it('leaves an ordinary span untouched', () => {
    const span = {
      data: {
        'http.url': 'https://www.boardsesh.com/api/v1/climbs?board=kilter&angle=40',
        'url.full': 'https://www.boardsesh.com/api/v1/climbs?board=kilter&angle=40',
        'db.system': 'postgresql',
      },
    };

    const redacted = redactSensitiveSpanUrls(span);

    expect(redacted.data['http.url']).toBe('https://www.boardsesh.com/api/v1/climbs?board=kilter&angle=40');
    expect(redacted.data['url.full']).toBe('https://www.boardsesh.com/api/v1/climbs?board=kilter&angle=40');
    expect(redacted.data['db.system']).toBe('postgresql');
  });

  it('handles a span with no URL attributes at all', () => {
    const span = { data: { 'db.system': 'postgresql', 'db.statement': 'select 1' } };

    expect(redactSensitiveSpanUrls(span).data).toEqual({ 'db.system': 'postgresql', 'db.statement': 'select 1' });
  });

  it('does not treat a non-session parameter as a session', () => {
    const url = 'https://www.boardsesh.com/profile?sessionCount=12';

    expect(stripSensitiveQueryString(url)).toBe(url);
  });

  it('redacts a relative auth URL too', () => {
    expect(stripSensitiveQueryString('/api/auth/callback/apple?code=abc')).toBe('/api/auth/callback/apple');
  });
});

describe('tagRailwayRequestId', () => {
  it('promotes the Railway edge request id to a tag', () => {
    // This is the join key: the same id appears on the Railway HTTP log line
    // for the request, so a slow trace can be looked up in the platform logs.
    const event: RailwayTaggableEvent = { request: { headers: { 'x-railway-request-id': 'req_01HZ' } } };

    expect(tagRailwayRequestId(event).tags).toEqual({ railway_request_id: 'req_01HZ' });
  });

  it('keeps tags that are already on the event', () => {
    const event: RailwayTaggableEvent = {
      request: { headers: { 'x-railway-request-id': 'req_01HZ' } },
      tags: { route: '/gyms' },
    };

    expect(tagRailwayRequestId(event).tags).toEqual({ route: '/gyms', railway_request_id: 'req_01HZ' });
  });

  it('does not throw, or invent a tag, when the header is absent', () => {
    // The normal case off Railway: local dev, tests, and any browser event.
    const eventsWithoutTheHeader: RailwayTaggableEvent[] = [
      {},
      { request: {} },
      { request: { headers: {} } },
      { request: { headers: { 'user-agent': 'curl' } } },
    ];

    for (const event of eventsWithoutTheHeader) {
      expect(() => tagRailwayRequestId(event)).not.toThrow();
      expect(tagRailwayRequestId(event).tags).toBeUndefined();
    }
  });

  it('returns the same event object the processor was handed', () => {
    const event: RailwayTaggableEvent = { request: { headers: { 'x-railway-request-id': 'req_01HZ' } } };

    expect(tagRailwayRequestId(event)).toBe(event);
  });
});
