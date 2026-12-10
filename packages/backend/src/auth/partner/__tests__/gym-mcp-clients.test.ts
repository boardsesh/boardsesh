import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  createGymMcpClientDiscovery,
  GYM_MCP_METADATA_FETCH_LIMITS,
  type GymMcpMetadataPreparation,
} from '../gym-mcp-clients';
import type { PartnerDatabase } from '../tables';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import { readGymMcpConfiguration } from '../../../mcp/gyms/configuration';
import { takePartnerBusyRefusals } from '../../../services/partner-busy-refusals';
import { logger } from '../../../utils/logger';

const CLIENT_ID = 'https://assistant.example/oauth/client.json';
const document = {
  client_id: CLIENT_ID,
  client_name: 'Test assistant',
  redirect_uris: ['https://assistant.example/callback'],
  token_endpoint_auth_method: 'none',
};

function authorize(clientId = CLIENT_ID): Request {
  const query = new URLSearchParams({ client_id: clientId, resource: 'https://api.boardsesh.com/mcp/gyms' });
  return new Request(`https://api.boardsesh.test/api/auth/oauth2/authorize?${query}`);
}

/** A token request: the only kind a stored record may serve when no fresh document comes back. */
function token(clientId = CLIENT_ID): Request {
  return new Request('https://api.boardsesh.test/api/auth/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, grant_type: 'refresh_token', refresh_token: 'opaque' }),
  });
}

function createDiscovery(fetchMetadata: ClientMetadataResourceFetch) {
  return createGymMcpClientDiscovery({} as unknown as PartnerDatabase, { fetchMetadata });
}

/** No fresh document: the OAuth operation falls back to the stored client inside its permit. */
const unavailable = expect.objectContaining({ kind: 'unverified', reason: 'unavailable' });
const invalid = (failedCheck?: string) =>
  expect.objectContaining({ kind: 'unverified', reason: 'invalid', ...(failedCheck ? { failedCheck } : {}) });
const prepared = expect.objectContaining({ kind: 'prepared' });
const statusOf = (preparation: GymMcpMetadataPreparation) =>
  preparation.kind === 'refused' ? preparation.response.status : undefined;

describe('gym MCP metadata preparation', () => {
  it.each([
    CLIENT_ID,
    'https://chatgpt.com.attacker.example/oauth/client.json',
    'https://sub.claude.ai/client.json',
    'https://chatgpt.com:8443/oauth/client.json',
  ])('refuses untrusted pilot identities before fetching or entering OAuth: %s', async (clientId) => {
    const fetchMetadata = vi.fn();
    const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
      fetchMetadata,
      configuration: { mode: 'pilot', pilotUserIds: [] },
    });
    const work = vi.fn();
    expect((await clients.withPreparedMetadata(authorize(clientId), work)).status).toBe(400);
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it.each(['https://chatgpt.com/oauth/client.json', 'https://claude.ai/oauth/mcp-oauth-client-metadata'])(
    'prepares a default pilot identity without requiring a session: %s',
    async (clientId) => {
      const metadata = { ...document, client_id: clientId, redirect_uris: [new URL('/callback', clientId).href] };
      const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () => Response.json(metadata));
      const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
        fetchMetadata,
        configuration: { mode: 'pilot', pilotUserIds: [] },
      });
      const work = vi.fn(async () => new Response());
      expect((await clients.withPreparedMetadata(authorize(clientId), work)).status).toBe(200);
      expect(fetchMetadata).toHaveBeenCalledOnce();
      expect(work).toHaveBeenCalledOnce();
    },
  );

  it('uses the configured pilot origins and fails closed for an empty list', async () => {
    const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () => Response.json(document));
    for (const origins of ['https://assistant.example,https://chatgpt.com', '']) {
      const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
        fetchMetadata,
        configuration: readGymMcpConfiguration({
          NODE_ENV: 'test',
          GYM_MCP_MODE: 'pilot',
          GYM_MCP_PILOT_CLIENT_ORIGINS: origins,
        }),
      });
      const work = vi.fn(async () => new Response());
      expect((await clients.withPreparedMetadata(authorize(), work)).status).toBe(origins ? 200 : 400);
      expect(work).toHaveBeenCalledTimes(origins ? 1 : 0);
    }
    expect(fetchMetadata).toHaveBeenCalledOnce();
  });

  it.each([
    'http://assistant.example',
    'https://assistant.example/path',
    'https://user:secret@assistant.example',
    'invalid',
  ])('fails closed only for gym metadata with malformed pilot origins: %s', async (origins) => {
    const configuration = readGymMcpConfiguration({
      NODE_ENV: 'test',
      GYM_MCP_MODE: 'pilot',
      GYM_MCP_PILOT_CLIENT_ORIGINS: origins,
    });
    expect(configuration?.pilotClientOrigins).toEqual([]);
    const fetchMetadata = vi.fn();
    const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, { fetchMetadata, configuration });
    const work = vi.fn(async () => new Response('training'));
    expect((await clients.withPreparedMetadata(authorize('https://chatgpt.com/oauth/client.json'), work)).status).toBe(
      400,
    );
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
    expect(await (await clients.withPreparedMetadata(authorize('training_client_id'), work)).text()).toBe('training');
    expect(work).toHaveBeenCalledOnce();
  });

  it('times out the entire preparation when the transport ignores abort', async () => {
    vi.useFakeTimers();
    try {
      const clients = createDiscovery(async () => new Promise<Response>(() => {}));
      const result = clients.prepareMetadata(token());
      await vi.advanceTimersByTimeAsync(5000);
      expect(await result).toEqual(unavailable);
    } finally {
      vi.useRealTimers();
    }
  });

  it('finishes the bounded secure fetch before entering the OAuth operation', async () => {
    const order: string[] = [];
    const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () => {
      order.push('network');
      return Response.json(document);
    });
    const clients = createDiscovery(fetchMetadata);
    const response = await clients.withPreparedMetadata(authorize(), async () => {
      order.push('oauth');
      return clients.discovery.fetchClientMetadataResource!(CLIENT_ID);
    });
    expect(await response.json()).toEqual(document);
    expect(order).toEqual(['network', 'oauth']);
    expect(fetchMetadata).toHaveBeenCalledTimes(1);
    expect(fetchMetadata.mock.calls[0]).toEqual([
      CLIENT_ID,
      expect.objectContaining({ method: 'GET', redirect: 'error' }),
    ]);
    await expect(clients.discovery.fetchClientMetadataResource!(CLIENT_ID)).rejects.toThrow('not prepared');
  });

  it('never hands the plugin a document it could not fetch', async () => {
    const clients = createDiscovery(async () => new Response(null, { status: 503 }));
    const response = await clients.withPreparedMetadata(token(), async () => {
      await expect(clients.discovery.fetchClientMetadataResource!(CLIENT_ID)).rejects.toThrow('not prepared');
      return new Response('checked');
    });
    expect(await response.text()).toBe('checked');
  });

  it('does not fetch managed partner identities', async () => {
    const fetchMetadata = vi.fn();
    const clients = createDiscovery(fetchMetadata);
    const response = await clients.withPreparedMetadata(
      authorize('partner_public_id'),
      async () => new Response('legacy'),
    );
    expect(await response.text()).toBe('legacy');
    expect(fetchMetadata).not.toHaveBeenCalled();
  });

  it('bounds validated cache freshness and honors responses that forbid shared caching', async () => {
    for (const cacheControl of [
      'public, max-age=600',
      'no-store',
      'private',
      'no-cache',
      'max-age=0',
      'max-age=60, max-age=120',
      's-maxage, max-age=600',
    ]) {
      const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () =>
        Response.json(document, { headers: { 'cache-control': cacheControl } }),
      );
      const clients = createDiscovery(fetchMetadata);
      for (let call = 0; call < 2; call += 1) {
        expect((await clients.withPreparedMetadata(authorize(), async () => new Response())).status).toBe(200);
      }
      expect(fetchMetadata).toHaveBeenCalledTimes(cacheControl.startsWith('public') ? 1 : 2);
    }
  });

  it('negotiates public PKCE when ChatGPT advertises none alongside its legacy JWT preference', async () => {
    const clients = createDiscovery(async () =>
      Response.json({
        ...document,
        token_endpoint_auth_method: 'private_key_jwt',
        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
        jwks_uri: 'https://assistant.example/oauth/jwks.json',
      }),
    );
    const response = await clients.withPreparedMetadata(authorize(), async () =>
      clients.discovery.fetchClientMetadataResource!(CLIENT_ID),
    );
    const received: unknown = await response.json();
    expect(received).toEqual(expect.objectContaining({ token_endpoint_auth_method: 'none' }));
    expect(received).not.toHaveProperty('jwks_uri');
  });

  it.each([
    'https://127.0.0.1/client.json',
    'https://169.254.169.254/client.json',
    'https://localhost/client.json',
    'https://assistant.example/client.json#fragment',
  ])('refuses unsafe client identifiers before fetching: %s', async (clientId) => {
    const fetchMetadata = vi.fn();
    const clients = createDiscovery(fetchMetadata);
    const work = vi.fn();
    const response = await clients.withPreparedMetadata(authorize(clientId), work);
    expect(response.status).toBe(400);
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it.each([
    { ...document, client_id: 'https://different.example/client.json' },
    { ...document, token_endpoint_auth_method: 'private_key_jwt', jwks_uri: 'https://assistant.example/keys.json' },
    { ...document, token_endpoint_auth_method: 'client_secret_post' },
    { ...document, client_name: '' },
  ])('never prepares invalid or secret-bearing metadata', async (metadata) => {
    const clients = createDiscovery(async () => Response.json(metadata));
    expect(await clients.prepareMetadata(authorize())).toEqual(invalid());
  });

  it('marks redirects and oversized documents invalid, naming the check', async () => {
    for (const [response, check] of [
      [new Response(null, { status: 302, headers: { location: CLIENT_ID } }), 'status'],
      [Response.json({ ...document, description: 'x'.repeat(6000) }), 'size'],
      [new Response('{}', { headers: { 'content-type': 'text/html' } }), 'content_type'],
    ] as const) {
      const clients = createDiscovery(async () => response);
      expect(await clients.prepareMetadata(authorize())).toEqual(invalid(check));
    }
  });

  it('prepares form token and signed consent requests without forwarding credentials', async () => {
    const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () => Response.json(document));
    const clients = createDiscovery(fetchMetadata);
    const token = new Request('https://api.boardsesh.test/api/auth/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'private=cookie' },
      body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: 'authorization_code', code: 'private-code' }),
    });
    const consent = new Request('https://api.boardsesh.test/api/auth/oauth2/consent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oauth_query: new URLSearchParams({ client_id: CLIENT_ID }).toString(), accept: true }),
    });
    for (const request of [token, consent]) {
      expect((await clients.withPreparedMetadata(request, async () => new Response())).status).toBe(200);
    }
    for (const call of fetchMetadata.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ headers: { accept: 'application/json' } }));
    }
  });

  it('refuses a non-default port before fetching, in every mode', async () => {
    const fetchMetadata = vi.fn();
    const clients = createDiscovery(fetchMetadata);
    const work = vi.fn();
    const response = await clients.withPreparedMetadata(authorize('https://assistant.example:8443/client.json'), work);
    expect(response.status).toBe(400);
    expect(fetchMetadata).not.toHaveBeenCalled();
  });
});

/** A transport that answers only when the test says so, or when the fetch is abandoned. */
function heldTransport() {
  const held: Array<{ url: string; answer: (response?: Response) => void }> = [];
  const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(
    (input, init) =>
      new Promise<Response>((resolve) => {
        const url = String(input);
        const answer = (response?: Response) =>
          resolve(
            response ?? Response.json({ ...document, client_id: url, redirect_uris: [new URL('/cb', url).href] }),
          );
        held.push({ url, answer });
        init?.signal?.addEventListener('abort', () => answer(new Response(null, { status: 404 })), { once: true });
      }),
  );
  return { held, fetchMetadata };
}

/** A transport that cannot connect, as a reset or a refused connection would. */
const unreachable: ClientMetadataResourceFetch = async () => {
  throw new Error('socket hang up');
};

describe('gym MCP metadata fetch bounds', () => {
  afterEach(() => {
    takePartnerBusyRefusals();
    vi.restoreAllMocks();
  });

  it('lets one address run one fetch at a time, and shares a fetch of the same client id', async () => {
    const { held, fetchMetadata } = heldTransport();
    const clients = createDiscovery(fetchMetadata);
    const first = clients.prepareMetadata(token(), 'address-a');
    await vi.waitFor(() => expect(held).toHaveLength(1));

    const otherClient = await clients.prepareMetadata(token('https://second.example/client.json'), 'address-a');
    expect(statusOf(otherClient)).toBe(429);
    if (otherClient.kind !== 'refused') {
      throw new Error('expected a refusal');
    }
    expect(otherClient.response.headers.get('retry-after')).toBe('2');
    expect((await otherClient.response.json()).error).toBe('rate_limited');
    expect(takePartnerBusyRefusals().get('oauth')?.metadata_rate_limited).toBe(1);

    const sameClient = clients.prepareMetadata(token(), 'address-a');
    const otherAddress = clients.prepareMetadata(token('https://third.example/client.json'), 'b');
    await vi.waitFor(() => expect(held).toHaveLength(2));
    for (const { answer } of held) {
      answer();
    }
    expect(await first).toEqual(prepared);
    expect(await sameClient).toEqual(prepared);
    expect(await otherAddress).toEqual(prepared);
    expect(fetchMetadata).toHaveBeenCalledTimes(2);
  });

  it('caps one address at 30 fetches a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () => new Response(null, { status: 404 }));
      const clients = createDiscovery(fetchMetadata);
      for (let index = 0; index < 30; index += 1) {
        expect(await clients.prepareMetadata(token(`https://assistant.example/${index}`), 'address')).toEqual(
          invalid('status'),
        );
      }
      const limited = await clients.prepareMetadata(token('https://assistant.example/31'), 'address');
      expect(statusOf(limited)).toBe(429);
      expect(fetchMetadata).toHaveBeenCalledTimes(30);
      vi.setSystemTime(Date.now() + 60_001);
      expect(await clients.prepareMetadata(token('https://assistant.example/32'), 'address')).toEqual(
        invalid('status'),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('queues past the global bound briefly, then goes without a fresh document', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { held, fetchMetadata } = heldTransport();
      const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
        fetchMetadata,
        limits: { ...GYM_MCP_METADATA_FETCH_LIMITS, concurrent: 1, queueLimit: 1 },
      });
      const running = clients.prepareMetadata(token('https://one.example/client.json'), 'a');
      await vi.waitFor(() => expect(held).toHaveLength(1));
      const waiting = clients.prepareMetadata(token('https://two.example/client.json'), 'b');
      expect(await clients.prepareMetadata(token('https://three.example/client.json'), 'c')).toEqual(unavailable);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await waiting).toEqual(unavailable);
      held[0].answer();
      expect(await running).toEqual(prepared);
      expect(fetchMetadata).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a whole site for five minutes only after three failures in a row, and logs it once', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const errorLine = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    try {
      const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(unreachable);
      const clients = createDiscovery(fetchMetadata);
      for (let failure = 1; failure <= 3; failure += 1) {
        expect(await clients.prepareMetadata(token(`https://a.slow.example/${failure}`), `r${failure}`)).toEqual(
          unavailable,
        );
      }
      expect(fetchMetadata).toHaveBeenCalledTimes(3);
      expect(errorLine).toHaveBeenCalledOnce();
      expect(errorLine.mock.calls[0]?.[0]).toBe(
        '[GymMcpMetadata] Client metadata site refused after repeated timeouts',
      );

      // Another subdomain and path of the same registrable domain: no fetch at all.
      const refused = await clients.prepareMetadata(token('https://b.slow.example/other'), 'b');
      expect(refused).toEqual(unavailable);
      if (refused.kind !== 'unverified' || refused.reason !== 'unavailable') {
        throw new Error('expected unavailable');
      }
      expect(refused.retryAfterSeconds).toBeGreaterThan(290);
      expect(fetchMetadata).toHaveBeenCalledTimes(3);

      vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
      fetchMetadata.mockImplementation(async (input) =>
        Response.json({ ...document, client_id: String(input), redirect_uris: ['https://b.slow.example/cb'] }),
      );
      expect(await clients.prepareMetadata(token('https://b.slow.example/other'), 'b')).toEqual(prepared);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets a failure streak once a fetch from the site succeeds', async () => {
    const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(unreachable);
    const clients = createDiscovery(fetchMetadata);
    for (const path of ['1', '2']) {
      await clients.prepareMetadata(token(`https://flaky.example/${path}`), path);
    }
    fetchMetadata.mockImplementationOnce(async (input) => Response.json({ ...document, client_id: String(input) }));
    expect(await clients.prepareMetadata(token('https://flaky.example/good'), 'g')).toEqual(prepared);
    for (const path of ['3', '4']) {
      await clients.prepareMetadata(token(`https://flaky.example/${path}`), path);
    }
    // Two failures since the success: still fetched.
    await clients.prepareMetadata(token('https://flaky.example/5'), '5');
    expect(fetchMetadata).toHaveBeenCalledTimes(6);
  });

  it('in pilot, refuses only the exact client id, so junk paths never get the real client refused', async () => {
    const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(unreachable);
    const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
      fetchMetadata,
      configuration: { mode: 'pilot', pilotUserIds: [] },
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await clients.prepareMetadata(token(`https://chatgpt.com/junk-${attempt}`), `junk-${attempt}`);
    }
    await clients.prepareMetadata(token('https://chatgpt.com/oauth/client.json'), 'real');
    expect(fetchMetadata).toHaveBeenCalledTimes(4);
  });

  it('lets a known-good client id past a refused site and past full global and per-site budgets', async () => {
    const { held, fetchMetadata } = heldTransport();
    const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
      fetchMetadata,
      limits: { ...GYM_MCP_METADATA_FETCH_LIMITS, concurrent: 1, queueLimit: 0, concurrentPerSite: 1 },
    });
    const known = 'https://assistant.example/oauth/known.json';
    const first = clients.prepareMetadata(token(known), 'a');
    await vi.waitFor(() => expect(held).toHaveLength(1));
    held[0].answer(Response.json({ ...document, client_id: known }, { headers: { 'cache-control': 'no-store' } }));
    expect(await first).toEqual(prepared);

    // Junk on the same site holds the only global slot and the only per-site place.
    const junk = clients.prepareMetadata(token('https://assistant.example/junk'), 'b');
    await vi.waitFor(() => expect(held).toHaveLength(2));
    const again = clients.prepareMetadata(token(known), 'a');
    await vi.waitFor(() => expect(held).toHaveLength(3));
    held[2].answer(Response.json({ ...document, client_id: known }));
    expect(await again).toEqual(prepared);
    held[1].answer(new Response(null, { status: 404 }));
    expect(await junk).toEqual(invalid('status'));
  });

  it('never refuses a site for a 5xx answer', async () => {
    const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () => new Response(null, { status: 502 }));
    const clients = createDiscovery(fetchMetadata);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(await clients.prepareMetadata(token('https://flaky.example/client.json'), `r${attempt}`)).toEqual(
        unavailable,
      );
    }
    expect(fetchMetadata).toHaveBeenCalledTimes(5);
  });

  it.each([
    { client_name: 'Boardsesh Gym Assistant' },
    { client_name: 'boardsesh assistant' },
    { client_name: 'Kilter helper' },
    { client_uri: 'https://www.boardsesh.com/' },
    { policy_uri: 'https://boardsesh.com/privacy' },
  ])('refuses a document that could pass for first-party: %o', async (fields) => {
    const clients = createDiscovery(async () => Response.json({ ...document, ...fields }));
    expect(await clients.prepareMetadata(token())).toEqual(invalid('consent_screen'));
  });

  /** Verbatim, as https://chatgpt.com/oauth/client.json and https://claude.ai/oauth/mcp-oauth-client-metadata served them. */
  it.each([
    {
      client_id: 'https://chatgpt.com/oauth/client.json',
      client_uri: 'https://chatgpt.com/',
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
      response_types: ['code'],
      client_name: 'ChatGPT',
      logo_uri: 'https://persistent.oaistatic.com/sonic/misc/openai-logo.png',
      token_endpoint_auth_signing_alg: 'RS256',
      jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
    },
    {
      client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      client_name: 'Claude',
      client_uri: 'https://claude.ai',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
  ])('prepares the live $client_name document under the pilot origins and the app-name rules', async (live) => {
    const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
      fetchMetadata: async () => Response.json(live, { headers: { 'cache-control': 'public, max-age=300' } }),
      configuration: { mode: 'pilot', pilotUserIds: [] },
    });
    expect(await clients.prepareMetadata(token(live.client_id))).toEqual(prepared);
  });

  it.each(['ChatGPT', 'Claude', 'Gym assistant'])('accepts an ordinary assistant name: %s', async (clientName) => {
    const clients = createDiscovery(async () =>
      Response.json({ ...document, client_name: clientName, client_uri: 'https://assistant.example/' }),
    );
    expect(await clients.prepareMetadata(token())).toEqual(prepared);
  });

  it('answers authorize and consent 503 without a fresh document, and lets only token routes go on', async () => {
    const clients = createDiscovery(async () => new Response(null, { status: 503 }));
    const consent = new Request('https://api.boardsesh.test/api/auth/oauth2/consent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oauth_query: new URLSearchParams({ client_id: CLIENT_ID }).toString(), accept: true }),
    });
    const revoke = new Request('https://api.boardsesh.test/api/auth/oauth2/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, token: 'opaque' }),
    });
    for (const request of [authorize(), consent]) {
      const preparation = await clients.prepareMetadata(request, `address-${request.method}`);
      expect(statusOf(preparation)).toBe(503);
    }
    expect(takePartnerBusyRefusals().get('oauth')?.metadata_unavailable).toBe(2);
    expect(await clients.prepareMetadata(token(), 'token')).toEqual(unavailable);
    expect(await clients.prepareMetadata(revoke, 'revoke')).toEqual(unavailable);
  });

  it('takes the exemption away from a known-good id once its own fetch times out', async () => {
    const known = 'https://assistant.example/oauth/known.json';
    const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () =>
      Response.json({ ...document, client_id: known }, { headers: { 'cache-control': 'no-store' } }),
    );
    const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
      fetchMetadata,
      limits: { ...GYM_MCP_METADATA_FETCH_LIMITS, failuresBeforeRefusingSite: 1 },
    });
    expect(await clients.prepareMetadata(token(known), 'a')).toEqual(prepared);
    fetchMetadata.mockImplementation(unreachable);
    // Its own failure refuses the site (one in a row here) and ends its exemption.
    expect(await clients.prepareMetadata(token(known), 'a')).toEqual(unavailable);
    expect(await clients.prepareMetadata(token(known), 'a')).toEqual(unavailable);
    expect(fetchMetadata).toHaveBeenCalledTimes(2);
  });

  it('caps known-good fetches per site, after which they take the ordinary slots', async () => {
    const { held, fetchMetadata } = heldTransport();
    const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
      fetchMetadata,
      limits: { ...GYM_MCP_METADATA_FETCH_LIMITS, concurrent: 1, queueLimit: 0, knownGoodConcurrentPerSite: 1 },
    });
    const ids = ['https://hang.example/one', 'https://hang.example/two'];
    for (const id of ids) {
      const first = clients.prepareMetadata(token(id), id);
      await vi.waitFor(() => expect(held.at(-1)?.url).toBe(id));
      held.at(-1)?.answer(Response.json({ ...document, client_id: id }, { headers: { 'cache-control': 'no-store' } }));
      expect(await first).toEqual(prepared);
    }
    // One known-good fetch on the site hangs; the second known-good id takes the ordinary slot.
    const hanging = clients.prepareMetadata(token(ids[0]), 'a');
    await vi.waitFor(() => expect(held).toHaveLength(3));
    const second = clients.prepareMetadata(token(ids[1]), 'b');
    await vi.waitFor(() => expect(held).toHaveLength(4));
    // A third id on the site finds both the known-good place and the only slot taken.
    expect(await clients.prepareMetadata(token('https://hang.example/three'), 'c')).toEqual(unavailable);
    for (const { answer } of held.slice(2)) {
      answer();
    }
    await Promise.all([hanging, second]);
  });
});
