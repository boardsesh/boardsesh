import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CredentialAuthorityUnavailable } from '@/app/lib/auth/credential-admission.server';

vi.mock('server-only', () => ({}));

const checkAdmin = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/admin/check-admin', () => ({ checkAdmin }));

const getPosthogDistinctId = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/feature-flags/server-distinct-id', () => ({ getPosthogDistinctId }));

const getServerFeatureFlagResolution = vi.hoisted(() => vi.fn());
const probeServerFeatureFlag = vi.hoisted(() => vi.fn());
const describeServerFeatureFlagConfig = vi.hoisted(() => vi.fn());

// A stand-in registry rather than the real one, which is empty today: with an
// empty array every assertion about the no-key path passes vacuously, including
// one against a route that had stopped reading the registry at all.
const REGISTERED_KEYS = vi.hoisted(() => ['registry-flag-a', 'registry-flag-b']);
vi.mock('@/app/flags', () => ({ SERVER_FEATURE_FLAG_KEYS: REGISTERED_KEYS }));

vi.mock('@/app/lib/feature-flags/server-feature-flag', () => ({
  ANONYMOUS_DISTINCT_ID: 'anonymous-web-visitor',
  describeServerFeatureFlagConfig,
  getServerFeatureFlagResolution,
  probeServerFeatureFlag,
}));

import { GET } from '../route';

const ADMIN = { authenticated: true as const, userId: 'admin-1', isAdmin: true, boardScopedOnly: false };

function request(url = 'https://www.boardsesh.com/api/internal/feature-flags') {
  return new Request(url);
}

beforeEach(() => {
  checkAdmin.mockReset().mockResolvedValue(ADMIN);
  getPosthogDistinctId.mockReset().mockResolvedValue('admin-1');
  getServerFeatureFlagResolution.mockReset().mockResolvedValue({ enabled: false, reason: 'override', detail: null });
  probeServerFeatureFlag.mockReset().mockResolvedValue({ enabled: true, reason: 'posthog-enabled', detail: null });
  describeServerFeatureFlagConfig.mockReset().mockReturnValue({
    apiKeySource: 'NEXT_PUBLIC_POSTHOG_KEY',
    host: 'https://us.i.posthog.com',
    overrides: {},
  });
});

describe('GET /api/internal/feature-flags', () => {
  it.each(['admin', 'viewer'] as const)(
    'returns a retryable response when %s admission is unavailable',
    async (stage) => {
      const unavailable = new CredentialAuthorityUnavailable();
      if (stage === 'admin') {
        checkAdmin.mockRejectedValue(unavailable);
      } else {
        getPosthogDistinctId.mockRejectedValue(unavailable);
      }

      const response = await GET(request());
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(getServerFeatureFlagResolution).not.toHaveBeenCalled();
      expect(probeServerFeatureFlag).not.toHaveBeenCalled();
    },
  );

  it('preserves unexpected errors for the normal server error boundary', async () => {
    const unexpected = new Error('Unexpected diagnostic failure');
    checkAdmin.mockRejectedValue(unexpected);
    await expect(GET(request())).rejects.toBe(unexpected);
  });

  it('turns a signed-out caller away', async () => {
    checkAdmin.mockResolvedValue({ authenticated: false });
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(getServerFeatureFlagResolution).not.toHaveBeenCalled();
  });

  it('turns a non-admin away', async () => {
    checkAdmin.mockResolvedValue({ ...ADMIN, isAdmin: false, boardScopedOnly: true });
    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(probeServerFeatureFlag).not.toHaveBeenCalled();
  });

  it('reports cached and live answers for both the visitor and the admin', async () => {
    const response = await GET(request('https://www.boardsesh.com/api/internal/feature-flags?key=some-server-flag'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');

    const body = await response.json();
    expect(body.flags).toHaveLength(1);
    expect(body.flags[0]).toEqual({
      key: 'some-server-flag',
      // Not in the registry, which is not a lesser answer — an ad-hoc `?key=`
      // gets the same 2x2 as a registered one.
      registered: false,
      cached: {
        public: { enabled: false, reason: 'override', detail: null },
        viewer: { enabled: false, reason: 'override', detail: null },
      },
      live: {
        public: { enabled: true, reason: 'posthog-enabled', detail: null },
        viewer: { enabled: true, reason: 'posthog-enabled', detail: null },
      },
    });
  });

  it('reads the ANONYMOUS cache entry, which is the one that 404s a visitor', async () => {
    await GET(request('https://www.boardsesh.com/api/internal/feature-flags?key=some-server-flag'));

    // The data cache is keyed per flag AND per person, so the admin's entry says
    // nothing about the entry a signed-out visitor's request used. Reading only
    // the admin's would make "cached off, live on" mean either staleness or the
    // admin being in a person-targeted rollout — the exact ambiguity this
    // endpoint exists to remove.
    expect(getServerFeatureFlagResolution).toHaveBeenCalledWith('some-server-flag', {
      distinctId: null,
      allowAnonymous: true,
    });
    expect(getServerFeatureFlagResolution).toHaveBeenCalledWith('some-server-flag', {
      distinctId: 'admin-1',
      allowAnonymous: true,
    });
    expect(probeServerFeatureFlag).toHaveBeenCalledWith('some-server-flag', {
      distinctId: null,
      allowAnonymous: true,
    });
  });

  it('marks a key that is not a registered server flag', async () => {
    const body = await (
      await GET(request('https://www.boardsesh.com/api/internal/feature-flags?key=renamed-in-the-dashboard'))
    ).json();

    // Allowed on purpose: `flag-missing` is the answer to "did someone rename
    // it?", which a membership check could never ask.
    expect(body.flags[0].registered).toBe(false);
    expect(body.flags[0].live.public).toMatchObject({ reason: 'posthog-enabled' });
  });

  it('covers every registered server flag when no key is given', async () => {
    const response = await GET(request());
    const body = await response.json();

    // Derived from the registry rather than hardcoded: the behaviour under test
    // is "covers every registered server flag", which the next server flag must
    // extend rather than break.
    expect(body.flags.map((flag: { key: string }) => flag.key)).toEqual(REGISTERED_KEYS);
    expect(body.flags.every((flag: { registered: boolean }) => flag.registered)).toBe(true);
    // Two audiences per key, so the fan-out grows with the registry — the cost
    // the docs warn about before it is long.
    expect(probeServerFeatureFlag).toHaveBeenCalledTimes(REGISTERED_KEYS.length * 2);
    expect(body.config).toMatchObject({
      apiKeySource: 'NEXT_PUBLIC_POSTHOG_KEY',
      anonymousDistinctId: 'anonymous-web-visitor',
    });
  });

  it('never returns the project key itself', async () => {
    describeServerFeatureFlagConfig.mockReturnValue({
      apiKeySource: 'POSTHOG_PROJECT_KEY',
      host: 'https://us.i.posthog.com',
      overrides: { 'some-server-flag': true },
    });

    const body = await (await GET(request())).text();
    expect(body).not.toContain('phc_');
  });

  it('skips the viewer columns when there is no signed-in person', async () => {
    // checkAdmin can only pass with a session, so this is belt-and-braces —
    // but a null distinct id must never be probed as if it were a person.
    getPosthogDistinctId.mockResolvedValue(null);

    const body = await (
      await GET(request('https://www.boardsesh.com/api/internal/feature-flags?key=some-server-flag'))
    ).json();
    expect(body.flags[0].cached.viewer).toBeNull();
    expect(body.flags[0].live.viewer).toBeNull();
    expect(body.viewerDistinctId).toBeNull();
    // One probe and one cached read for the public column, and nothing for the
    // viewer one.
    expect(probeServerFeatureFlag).toHaveBeenCalledTimes(1);
    expect(getServerFeatureFlagResolution).toHaveBeenCalledTimes(1);
  });

  it('accepts a dot-separated key, which PostHog allows', async () => {
    const response = await GET(request('https://www.boardsesh.com/api/internal/feature-flags?key=some.server.flag.v2'));
    expect(response.status).toBe(200);
  });

  // Shape, not membership: an unregistered key is answerable on purpose (see
  // the `registered: false` test above), a path-traversal string is not — the
  // slashes are what disqualify it, dots on their own are fine.
  it('rejects a key that is not shaped like a flag key', async () => {
    const response = await GET(
      request('https://www.boardsesh.com/api/internal/feature-flags?key=' + encodeURIComponent('../../etc/passwd')),
    );
    expect(response.status).toBe(400);
    expect(probeServerFeatureFlag).not.toHaveBeenCalled();
  });
});
