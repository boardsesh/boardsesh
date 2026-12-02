import { describe, expect, it, vi } from 'vite-plus/test';
import { createGymMcpClientDiscovery, GYM_MCP_METADATA_FETCH_LIMITS } from '../gym-mcp-clients';
import type { PartnerDatabase } from '../tables';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import { readGymMcpConfiguration } from '../../../mcp/gyms/configuration';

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

function createDiscovery(fetchMetadata: ClientMetadataResourceFetch) {
  return createGymMcpClientDiscovery({} as unknown as PartnerDatabase, { fetchMetadata });
}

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
      const work = vi.fn(async () => new Response());
      const result = clients.withPreparedMetadata(authorize(), work);
      await vi.advanceTimersByTimeAsync(5000);
      expect((await result).status).toBe(503);
      expect(work).not.toHaveBeenCalled();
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
  ])('does not start OAuth for invalid or secret-bearing metadata', async (metadata) => {
    const clients = createDiscovery(async () => Response.json(metadata));
    const work = vi.fn();
    const response = await clients.withPreparedMetadata(authorize(), work);
    expect(response.status).toBe(400);
    expect(work).not.toHaveBeenCalled();
  });

  it('rejects redirects and oversized documents before OAuth starts', async () => {
    for (const response of [
      new Response(null, { status: 302, headers: { location: CLIENT_ID } }),
      Response.json({ ...document, description: 'x'.repeat(6000) }),
    ]) {
      const clients = createDiscovery(async () => response);
      const work = vi.fn();
      expect((await clients.withPreparedMetadata(authorize(), work)).status).toBe(400);
      expect(work).not.toHaveBeenCalled();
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
    for (const request of [token, consent])
      expect((await clients.withPreparedMetadata(request, async () => new Response())).status).toBe(200);
    for (const call of fetchMetadata.mock.calls)
      expect(call[1]).toEqual(expect.objectContaining({ headers: { accept: 'application/json' } }));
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

describe('gym MCP metadata fetch bounds', () => {
  const work = async () => new Response('ok');

  it('lets one address run one fetch at a time, and shares a fetch of the same client id', async () => {
    const { held, fetchMetadata } = heldTransport();
    const clients = createDiscovery(fetchMetadata);
    const first = clients.withPreparedMetadata(authorize(), work, 'address-a');
    await vi.waitFor(() => expect(held).toHaveLength(1));

    const otherClient = await clients.withPreparedMetadata(
      authorize('https://second.example/client.json'),
      work,
      'address-a',
    );
    expect(otherClient.status).toBe(429);
    expect(otherClient.headers.get('retry-after')).toBe('2');
    expect((await otherClient.json()).error).toBe('rate_limited');

    const sameClient = clients.withPreparedMetadata(authorize(), work, 'address-a');
    const otherAddress = clients.withPreparedMetadata(authorize('https://third.example/client.json'), work, 'b');
    await vi.waitFor(() => expect(held).toHaveLength(2));
    for (const { answer } of held) answer();
    expect((await first).status).toBe(200);
    expect((await sameClient).status).toBe(200);
    expect((await otherAddress).status).toBe(200);
    expect(fetchMetadata).toHaveBeenCalledTimes(2);
  });

  it('caps one address at 30 fetches a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const fetchMetadata = vi.fn<ClientMetadataResourceFetch>(async () => new Response(null, { status: 404 }));
      const clients = createDiscovery(fetchMetadata);
      for (let index = 0; index < 30; index += 1) {
        const answered = await clients.withPreparedMetadata(
          authorize(`https://assistant.example/${index}`),
          work,
          'address',
        );
        expect(answered.status).toBe(400);
      }
      const limited = await clients.withPreparedMetadata(authorize('https://assistant.example/31'), work, 'address');
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(fetchMetadata).toHaveBeenCalledTimes(30);
      vi.setSystemTime(Date.now() + 60_001);
      expect(
        (await clients.withPreparedMetadata(authorize('https://assistant.example/32'), work, 'address')).status,
      ).toBe(400);
    } finally {
      vi.useRealTimers();
    }
  });

  it('queues past the global bound briefly, then answers 503', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { held, fetchMetadata } = heldTransport();
      const clients = createGymMcpClientDiscovery({} as unknown as PartnerDatabase, {
        fetchMetadata,
        limits: { ...GYM_MCP_METADATA_FETCH_LIMITS, concurrent: 1, queueLimit: 1 },
      });
      const running = clients.withPreparedMetadata(authorize('https://one.example/client.json'), work, 'a');
      await vi.waitFor(() => expect(held).toHaveLength(1));
      const waiting = clients.withPreparedMetadata(authorize('https://two.example/client.json'), work, 'b');
      const refusedAtOnce = await clients.withPreparedMetadata(
        authorize('https://three.example/client.json'),
        work,
        'c',
      );
      expect(refusedAtOnce.status).toBe(503);
      await vi.advanceTimersByTimeAsync(1000);
      expect((await waiting).status).toBe(503);
      held[0].answer();
      expect((await running).status).toBe(200);
      expect(fetchMetadata).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a whole site for five minutes after a fetch there times out', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const { held, fetchMetadata } = heldTransport();
      const clients = createDiscovery(fetchMetadata);
      const slow = clients.withPreparedMetadata(authorize('https://a.slow.example/client.json'), work, 'a');
      await vi.advanceTimersByTimeAsync(5000);
      expect((await slow).status).toBe(503);

      // Another subdomain and path of the same registrable domain: no fetch at all.
      const refused = await clients.withPreparedMetadata(authorize('https://b.slow.example/other'), work, 'b');
      expect(refused.status).toBe(503);
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(290);
      expect(fetchMetadata).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
      const retried = clients.withPreparedMetadata(authorize('https://b.slow.example/other'), work, 'b');
      await vi.waitFor(() => expect(held).toHaveLength(2));
      held[1].answer();
      expect((await retried).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps fetching a client id that validated recently, and never refuses a site for a 5xx', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const { held, fetchMetadata } = heldTransport();
      const clients = createDiscovery(fetchMetadata);
      const known = 'https://assistant.example/oauth/known.json';
      const first = clients.withPreparedMetadata(authorize(known), work, 'a');
      await vi.waitFor(() => expect(held).toHaveLength(1));
      held[0].answer(Response.json({ ...document, client_id: known }, { headers: { 'cache-control': 'no-store' } }));
      expect((await first).status).toBe(200);

      const slow = clients.withPreparedMetadata(authorize('https://other.assistant.example/x'), work, 'b');
      await vi.advanceTimersByTimeAsync(5000);
      expect((await slow).status).toBe(503);

      const again = clients.withPreparedMetadata(authorize(known), work, 'a');
      await vi.waitFor(() => expect(held).toHaveLength(3));
      held[2].answer(Response.json({ ...document, client_id: known }));
      expect((await again).status).toBe(200);

      const failing = clients.withPreparedMetadata(authorize('https://flaky.example/client.json'), work, 'c');
      await vi.waitFor(() => expect(held).toHaveLength(4));
      held[3].answer(new Response(null, { status: 502 }));
      expect((await failing).status).toBe(503);
      const next = clients.withPreparedMetadata(authorize('https://flaky.example/client.json'), work, 'c');
      await vi.waitFor(() => expect(held).toHaveLength(5));
      held[4].answer(Response.json({ ...document, client_id: 'https://flaky.example/client.json' }));
      expect((await next).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { client_name: 'Boardsesh Gym Assistant' },
    { client_name: 'boardsesh assistant' },
    { client_name: 'Kilter helper' },
    { client_uri: 'https://www.boardsesh.com/' },
    { policy_uri: 'https://boardsesh.com/privacy' },
  ])('refuses a document that could pass for first-party: %o', async (fields) => {
    const clients = createDiscovery(async () => Response.json({ ...document, ...fields }));
    const workSpy = vi.fn(work);
    expect((await clients.withPreparedMetadata(authorize(), workSpy)).status).toBe(400);
    expect(workSpy).not.toHaveBeenCalled();
  });

  it.each(['ChatGPT', 'Claude', 'Gym assistant'])('accepts an ordinary assistant name: %s', async (clientName) => {
    const clients = createDiscovery(async () =>
      Response.json({ ...document, client_name: clientName, client_uri: 'https://assistant.example/' }),
    );
    expect((await clients.withPreparedMetadata(authorize(), work)).status).toBe(200);
  });
});
