import { eq } from 'drizzle-orm';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { users, userProfiles, referralNames, referrals } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { request, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { WebSocket } from 'ws';

import { API_HOSTNAME, isApiHost, rejectApiHostRequest } from '../handlers/api-host';
import { startServer } from '../server';

describe('isApiHost', () => {
  it.each([
    [API_HOSTNAME],
    ['API.Boardsesh.COM'],
    [`${API_HOSTNAME}:443`],
    [`${API_HOSTNAME}:`],
    [`${API_HOSTNAME}.`],
    [`${API_HOSTNAME}.:8443`],
    [` ${API_HOSTNAME} `],
    [`${API_HOSTNAME}..`],
    [`${API_HOSTNAME}:abc`],
    [`${API_HOSTNAME}:1:2`],
    [`${API_HOSTNAME}/`],
    [`${API_HOSTNAME}/x`],
    [`${API_HOSTNAME}?x`],
    [`${API_HOSTNAME}#x`],
    [`u@${API_HOSTNAME}`],
    [`a@b@${API_HOSTNAME}`],
    [`${API_HOSTNAME}@`],
    [`${API_HOSTNAME}@@`],
    [`${API_HOSTNAME}\\`],
    [`${API_HOSTNAME}, x`],
    [`/${API_HOSTNAME}`],
    [`\\${API_HOSTNAME}`],
    ['%61pi.boardsesh.com'],
    ['api%2eboardsesh.com'],
    ['a\tpi.boardsesh.com'],
    [`\xad${API_HOSTNAME}`],
    ['\xaapi.boardsesh.com'],
    ['api.b\xbaardsesh.com'],
    [`${API_HOSTNAME} x`],
    [`${API_HOSTNAME}<`],
    [`${API_HOSTNAME}>`],
    [`${API_HOSTNAME}|`],
    [`${API_HOSTNAME}%`],
    [`${API_HOSTNAME}[`],
    [`${API_HOSTNAME}]`],
    [`${API_HOSTNAME}^`],
    [`${API_HOSTNAME};`],
    [`${API_HOSTNAME}&`],
    [`${API_HOSTNAME}!`],
    [`${API_HOSTNAME}$`],
    [`${API_HOSTNAME}'`],
    [`${API_HOSTNAME}(`],
    [`${API_HOSTNAME})`],
    [`${API_HOSTNAME}*`],
    [`${API_HOSTNAME}+`],
    [`${API_HOSTNAME}=`],
    [`${API_HOSTNAME}_`],
    [`${API_HOSTNAME}~`],
    [`${API_HOSTNAME}\xe9`],
  ])('recognises %j', (hostHeader) => {
    expect(isApiHost(hostHeader)).toBe(true);
  });

  it.each([
    ['ws.boardsesh.com'],
    ['www.boardsesh.com'],
    ['localhost:8080'],
    ['boardsesh-backend.railway.internal:8080'],
    ['[::1]:8080'],
    [`${API_HOSTNAME}.evil.com`],
    ['notapi.boardsesh.com'],
    [`${API_HOSTNAME}.evil.example`],
    [`evil.example/${API_HOSTNAME}`],
    [`evil.com/${API_HOSTNAME}`],
    [`evil.com?${API_HOSTNAME}`],
    [`evil.com#${API_HOSTNAME}`],
    [`${API_HOSTNAME}@evil.com`],
    [`evil.com:${API_HOSTNAME}`],
    [`x.${API_HOSTNAME}`],
    [`x-${API_HOSTNAME}`],
    [`${API_HOSTNAME}-x`],
    [`${API_HOSTNAME}x`],
    [''],
    [undefined],
  ])('does not recognise %j', (hostHeader) => {
    expect(isApiHost(hostHeader)).toBe(false);
  });

  // The dispatcher trusts what `new URL` reads, so nothing it reads as the API
  // host may slip past the filter. Latin-1, as Node decodes header bytes.
  // `@` is left out because what follows it is the host, and here nothing does.
  it('recognises the API host followed by any byte that cannot continue a name', () => {
    const missed: string[] = [];
    for (let byte = 1; byte <= 255; byte += 1) {
      const character = String.fromCharCode(byte);
      if (/[a-z0-9.@-]/i.test(character)) {
        continue;
      }
      if (!isApiHost(`${API_HOSTNAME}${character}`)) {
        missed.push(`${API_HOSTNAME}${character}`);
      }
    }
    expect(missed).toEqual([]);
  });

  it('recognises every single-byte variation that new URL reads as the API host', () => {
    const missed: string[] = [];
    for (let position = 0; position <= API_HOSTNAME.length; position += 1) {
      for (let byte = 1; byte <= 255; byte += 1) {
        const character = String.fromCharCode(byte);
        const candidates = [
          API_HOSTNAME.slice(0, position) + character + API_HOSTNAME.slice(position),
          API_HOSTNAME.slice(0, position) + character + API_HOSTNAME.slice(position + 1),
        ];
        for (const candidate of candidates) {
          if (URL.canParse(`http://${candidate}`) && new URL(`http://${candidate}`).hostname === API_HOSTNAME) {
            if (!isApiHost(candidate)) {
              missed.push(candidate);
            }
          }
        }
      }
    }
    expect(missed).toEqual([]);
  });
});

describe('rejectApiHostRequest', () => {
  function respondingTo(method: string, pathname: string, host: string) {
    const written: { status?: number; headers?: Record<string, string>; body?: string } = {};
    const response = {
      writeHead(status: number, headers: Record<string, string>) {
        written.status = status;
        written.headers = headers;
      },
      end(body: string) {
        written.body = body;
      },
    };
    const incoming = { method, headers: { host } };
    const rejected = rejectApiHostRequest(
      incoming as unknown as IncomingMessage,
      response as unknown as ServerResponse,
      pathname,
    );
    return { rejected, written };
  }

  it('lets GET /health through on the API host without writing anything', () => {
    expect(respondingTo('GET', '/health', API_HOSTNAME)).toEqual({ rejected: false, written: {} });
  });

  it.each([
    ['GET', '/health/db'],
    ['GET', '/health/'],
    ['HEAD', '/health'],
    ['POST', '/health'],
    ['OPTIONS', '/health'],
    ['GET', '/graphql'],
    ['POST', '/graphql'],
    ['GET', '/robots.txt'],
    ['POST', '/auth/native/credentials'],
    ['GET', '/'],
  ])('answers %s %s with the plain 404', (method, pathname) => {
    expect(respondingTo(method, pathname, API_HOSTNAME)).toEqual({
      rejected: true,
      written: {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Not found' }),
      },
    });
  });

  it.each([
    ['GET', '/graphql'],
    ['POST', '/auth/native/credentials'],
    ['GET', '/robots.txt'],
  ])('leaves %s %s alone on every other host', (method, pathname) => {
    expect(respondingTo(method, pathname, 'ws.boardsesh.com')).toEqual({ rejected: false, written: {} });
  });
});

// The dispatcher and the upgrade check live inside startServer, so these drive
// the real server to prove both are actually wired to the filter.
describe('the running server on restricted hosts', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let port = 0;

  beforeAll(async () => {
    process.env.PORT = '0';
    server = await startServer();
    if (!server.httpServer.listening) {
      await once(server.httpServer, 'listening');
    }
    const address = server.httpServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP test server address');
    }
    port = address.port;
  });

  afterAll(async () => {
    server.cleanupIntervals();
    await new Promise<void>((resolve) => server.wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.httpServer.close(() => resolve()));
  });

  function send(method: string, path: string, host: string, body?: string) {
    return new Promise<{ status: number | undefined; body: string; headers: IncomingMessage['headers'] }>(
      (resolve, reject) => {
        const outgoing = request(
          { port, path, method, agent: false, headers: { Host: host, 'Content-Type': 'application/json' } },
          (incoming) => {
            let received = '';
            incoming.setEncoding('utf8');
            incoming.on('data', (chunk: string) => {
              received += chunk;
            });
            incoming.on('end', () =>
              resolve({ status: incoming.statusCode, body: received, headers: incoming.headers }),
            );
          },
        );
        outgoing.on('error', reject);
        outgoing.end(body);
      },
    );
  }

  function openWebSocket(host: string) {
    return new Promise<'open' | number>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/graphql`, 'graphql-transport-ws', {
        headers: { Host: host },
      });
      socket.once('open', () => {
        socket.terminate();
        resolve('open');
      });
      socket.once('unexpected-response', (clientRequest, response) => {
        const status = response.statusCode ?? 0;
        clientRequest.destroy();
        resolve(status);
      });
      socket.once('error', reject);
    });
  }

  it('answers GET /health', async () => {
    expect((await send('GET', '/health', API_HOSTNAME)).status).toBe(200);
  });

  it.each([
    ['GET', '/health/db'],
    ['GET', '/robots.txt'],
    ['GET', '/graphql'],
    // PARTNER_OAUTH_MODE is unset in this suite, so every partner route is off.
    ['GET', '/api/auth/oauth2/authorize'],
    ['POST', '/api/auth/oauth2/token'],
    ['POST', '/api/auth/oauth2/revoke'],
    ['POST', '/api/auth/oauth2/consent'],
    ['POST', '/api/auth/oauth2/consent-details'],
    ['GET', '/.well-known/oauth-authorization-server/api/auth'],
    ['GET', '/api/auth/.well-known/oauth-authorization-server'],
    ['GET', '/api/auth/error'],
    // The public /v1 API shares the mode, so it is off too.
    ['GET', '/v1/me'],
    ['DELETE', '/v1/connection'],
    ['OPTIONS', '/v1/me'],
    ['OPTIONS', '/v1/connection'],
    ['GET', '/v1/openapi.json'],
    // So are the logbook routes (L4).
    ['GET', '/v1/logbook/changes'],
    ['GET', '/v1/logbook/changes?cursor=c3.expired'],
    ['GET', '/v1/logbook/ticks/0d6c4a2e-8f1b-4b7e-9c3a-5e2f1d0a9b77'],
    ['OPTIONS', '/v1/logbook/changes'],
    ['OPTIONS', '/v1/logbook/ticks/0d6c4a2e-8f1b-4b7e-9c3a-5e2f1d0a9b77'],
  ])('answers %s %s with 404', async (method, path) => {
    expect(await send(method, path, API_HOSTNAME)).toMatchObject({
      status: 404,
      body: JSON.stringify({ error: 'Not found' }),
    });
  });

  it('refuses a GraphQL POST that ws.boardsesh.com accepts', async () => {
    const query = JSON.stringify({ query: '{ __typename }' });
    expect((await send('POST', '/graphql', API_HOSTNAME, query)).status).toBe(404);
    expect((await send('POST', '/graphql', 'ws.boardsesh.com', query)).status).toBe(200);
  });

  it('refuses a WebSocket upgrade that ws.boardsesh.com accepts', async () => {
    await expect(openWebSocket(API_HOSTNAME)).resolves.toBe(404);
    await expect(openWebSocket('ws.boardsesh.com')).resolves.toBe('open');
  });

  it.each([`${API_HOSTNAME}@`, `${API_HOSTNAME}@@`])(
    'answers Host %j over HTTP without serving GraphQL',
    async (host) => {
      const { status } = await send('GET', '/graphql', host);
      expect([400, 404]).toContain(status);
    },
  );

  it.each([`${API_HOSTNAME}@`, `${API_HOSTNAME}@@`])('refuses a WebSocket upgrade with Host %j', async (host) => {
    await expect(openWebSocket(host)).resolves.not.toBe('open');
  });

  it('keeps robots.txt on ws.boardsesh.com', async () => {
    expect((await send('GET', '/robots.txt', 'ws.boardsesh.com')).status).toBe(200);
  });

  it.each(['bse.sh', 'WWW.BSE.SH.:443', 'bse%2esh'])('isolates %s from API and subscription requests', async (host) => {
    await expect(openWebSocket(host)).resolves.toBe(404);
    for (const path of ['/graphql', '/health', '/auth/native/credentials', '/share-links', '/v1/me']) {
      expect((await send('POST', path, host, '{}')).status).toBe(404);
      expect((await send('GET', path, host)).status).toBe(404);
    }
  });

  it('serves verified links without granting credentials or trusting a debug build', async () => {
    const apple = await send('GET', '/.well-known/apple-app-site-association', 'bse.sh');
    expect(apple.status).toBe(200);
    expect(JSON.parse(apple.body).applinks.details).toEqual([
      {
        appID: '9L3HKPZBH3.com.boardsesh.app',
        paths: ['/c/*', '/p/*', '/u/*', '/t/*', '/s/*', '/g/*', '/b/*'],
      },
    ]);
    const android = await send('GET', '/.well-known/assetlinks.json', 'bse.sh');
    expect(android.status).toBe(200);
    expect(JSON.parse(android.body)).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.boardsesh.app',
          sha256_cert_fingerprints: expect.any(Array),
        },
      },
    ]);
    expect((await send('GET', '/?next=https://example.org', 'bse.sh')).headers.location).toBe(
      'https://www.boardsesh.com/',
    );
  });

  it('isolates referral redirects from ordinary shares and never credits previews', async () => {
    const userId = randomUUID();
    const name = 'crew' + userId.slice(0, 8);
    await db.insert(users).values({ id: userId, email: userId + '@test.com' });
    await db.insert(referralNames).values({ name, userId });
    for (const method of ['GET', 'HEAD']) {
      const reply = await send(
        method,
        '/r/' + name.toUpperCase() + '?utm_source=ig&next=https://example.org',
        'bse.sh',
      );
      expect(reply.status).toBe(302);
      expect(reply.headers.location).toBe('https://www.boardsesh.com/?bse_ref=' + name);
      expect(reply.headers['cache-control']).toContain('no-store');
      expect(reply.headers['referrer-policy']).toBe('no-referrer');
    }
    for (const method of ['GET', 'HEAD']) {
      const reply = await send(method, '/share-links/r/' + name, 'ws.boardsesh.com');
      expect(reply.status).toBe(302);
      expect(reply.headers.location).toBe('https://www.boardsesh.com/?bse_ref=' + name);
      expect(reply.headers['cache-control']).toContain('no-store');
      expect(reply.headers['x-robots-tag']).toBe('noindex, follow');
    }
    expect((await send('POST', '/share-links/r/' + name, 'ws.boardsesh.com')).status).toBe(404);
    expect((await send('GET', '/share-links/r/unknown', 'ws.boardsesh.com')).status).toBe(404);
    expect((await send('POST', '/r/' + name, 'bse.sh')).status).toBe(404);
    expect((await send('GET', '/r/unknown/extra', 'bse.sh')).status).toBe(404);
    expect((await send('GET', '/r/unknown', 'bse.sh')).status).toBe(404);
    expect(await db.select().from(referrals).where(eq(referrals.referrerId, userId))).toHaveLength(0);
  });

  it('converges concurrent shares, rechecks visibility and preserves the public page for previews', async () => {
    const id = randomUUID();
    await db.insert(users).values({ id, email: `${id}@test.com` });
    const path = `/profile/${id}`;
    const issue = () => send('POST', '/share-links', 'ws.boardsesh.com', JSON.stringify({ path }));
    const replies = await Promise.all(Array.from({ length: 6 }, issue));
    expect(replies.map((reply) => reply.status)).toEqual(Array(6).fill(200));
    expect(new Set(replies.map((reply) => reply.body)).size).toBe(1);
    const short = new URL(JSON.parse(replies[0].body).url);
    expect(short.origin).toBe('https://bse.sh');
    expect(short.pathname).toMatch(/^\/u\/[a-zA-Z0-9]{8}$/);
    const lookup = () => send('GET', '/share-links' + short.pathname, 'ws.boardsesh.com');
    expect(JSON.parse((await lookup()).body)).toEqual({ path });
    for (const method of ['GET', 'HEAD']) {
      const result = await send(method, short.pathname + '?next=https://example.org', short.host);
      expect(result.status).toBe(302);
      expect(result.headers.location).toBe('https://www.boardsesh.com' + path);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.body).toBe('');
    }
    expect((await send('GET', short.pathname.replace('/u/', '/p/'), short.host)).status).toBe(404);
    await db.insert(userProfiles).values({ userId: id, isPrivate: true });
    expect((await issue()).status).toBe(404);
    expect((await lookup()).status).toBe(404);
    expect((await send('GET', short.pathname, short.host)).status).toBe(404);
  });

  it.each(['https://example.org', '//example.org', '/join/123', '/b/home?invite=abc', '/profile/user-123?sig=abc'])(
    'declines arbitrary or private target %s',
    async (path) => {
      expect((await send('POST', '/share-links', 'ws.boardsesh.com', JSON.stringify({ path }))).status).toBe(404);
    },
  );
});
