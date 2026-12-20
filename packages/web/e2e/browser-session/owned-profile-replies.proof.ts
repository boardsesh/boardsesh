import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { test as base, expect, type Page, type Request } from '@playwright/test';
import { startEdge } from '../../partner-oauth-e2e/edge';
import { createCertificate } from './certificate';
import { ResponseHolds, SetCookieLog, startControlServer } from './control-server';
import type { OwnedControllerControl } from './owned-controller-reply';
import { OwnedProfileHolds } from './owned-profile-holds';
import { profileRequestFingerprint, profileRequestSubject, type ProfileSubject } from './owned-profile-identity';
import {
  armOwnedProfileReplies,
  observeOwnedProfileSubject,
  disposeOwnedProfileReplies,
} from './owned-profile-replies';
import { withOwnedProfileProofResources } from './owned-profile-proof-resources';
import { ServerSet } from './servers';
import { prepareAppPage } from './app-page-preparation';
import { APP_HOST, APP_ORIGIN, WS_HOST } from './stack';

const QUERY = 'query GetProfile { profile { id email displayName avatarUrl isTester createdAt favoriteCount } }';
const REPLY = '{"data":{"profile":{"displayName":"Owned reply"}}}';
const CLIENT = 'boardsesh-mobile-web/proof (web)';
const encodedBody = (kind: string) =>
  Buffer.from(
    JSON.stringify({
      operationName: kind === 'peer-error' ? 'Other' : 'GetProfile',
      query: kind === 'peer-error' ? 'query Other { ping }' : QUERY,
      proofKind: kind,
    }),
  );
interface BrowserProof extends Window {
  ownedHeaders: Record<string, string>;
  ownedResults: Record<string, Promise<{ status: number; body: string } | { aborted: true }>>;
  ownedAborts: Record<string, AbortController>;
  ownedPrefixes: Record<string, string>;
}
interface Evidence {
  requests: number;
  preflights: number;
  bodyPreserved: boolean;
  authPreserved: boolean;
  requestBytesEqual: boolean;
  headerPolicyPreserved: boolean;
  privateTagAbsent: boolean;
  kindCounts: { target: number; outside: number; other: number };
  exactOutsideRepeats: number;
}
const test = base.extend<{
  loopback: {
    page: Page;
    subject: ProfileSubject;
    holds: OwnedProfileHolds;
    control: OwnedControllerControl;
    evidence: Evidence;
    openPage(): Promise<Page>;
    finishBodies(): void;
    denyNext(): void;
    forgeNext(page: Page): Promise<void>;
    earlyOriginal(outsideStream?: boolean): Promise<{
      finishUpload(): void;
      responseSeen(): boolean;
      receivedBytes(): number;
      result: Promise<{ status: number; body: string }>;
      group: { id: string; key: string };
      fingerprint: string;
      fullFingerprint: string;
    }>;
  };
}>({
  loopback: async ({ browser }, use, testInfo) =>
    withOwnedProfileProofResources(async (own) => {
      const artifacts = resolve(__dirname, '../../../../.boardsesh/owned-profile');
      mkdirSync(artifacts, { recursive: true });
      const directory = mkdtempSync(resolve(artifacts, 'transparent-loopback-'));
      own(async () => {
        rmSync(directory, { recursive: true, force: true });
      });
      const certificate = createCertificate(directory);
      const subject = { userId: randomUUID(), sessionId: randomUUID() };
      const signingKey = randomBytes(32);
      const cookie = randomUUID();
      const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString('base64url');
      const tokenPrefix = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ iss: 'boardsesh', aud: 'boardsesh-browser', sub: subject.userId, sid: subject.sessionId, gen: 0, iat: 1, exp: 901 })}`;
      const authorization = `Bearer ${tokenPrefix}.${createHmac('sha256', signingKey).update(tokenPrefix).digest('base64url')}`;
      const holds = new OwnedProfileHolds();
      const sockets = new Set<Socket>();
      const pendingBodies: { response: ServerResponse; suffix: Buffer }[] = [];
      const encoded = gzipSync(REPLY);
      let denyNext = false;
      let earlyNext = false;
      let earlyStreamNext = false;
      let firstBody: Buffer | undefined;
      let firstOutsideFingerprint: string | undefined;
      const evidence: Evidence = {
        requests: 0,
        preflights: 0,
        bodyPreserved: true,
        authPreserved: true,
        requestBytesEqual: true,
        headerPolicyPreserved: true,
        privateTagAbsent: true,
        kindCounts: { target: 0, outside: 0, other: 0 },
        exactOutsideRepeats: 0,
      };
      own(async () => {
        await expect.poll(() => sockets.size).toBe(0);
        expect(holds.size).toBe(0);
        await testInfo.attach('transparent-profile-safe-evidence', {
          contentType: 'application/json',
          body: JSON.stringify({ ...evidence, remainingGroups: holds.size, remainingSockets: sockets.size }),
        });
      });
      own(async () => {
        await holds.cancelAll();
      });
      const upstream = createServer(async (request, response) => {
        if (request.headers.host === APP_HOST) {
          if (request.url === '/redirect') {
            response.writeHead(302, { location: '/profile' });
            response.end();
            return;
          }
          response.writeHead(200, { 'content-type': 'text/html' });
          response.end('<!doctype html><title>Transparent Profile proof</title>');
          return;
        }
        const cors = {
          'access-control-allow-origin': APP_ORIGIN,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-headers': 'authorization,content-type,x-boardsesh-client,x-boardsesh-platform',
        };
        if (request.method === 'OPTIONS') {
          evidence.preflights += 1;
          response.writeHead(204, cors);
          response.end();
          return;
        }
        const credential = request.headers.authorization ?? '';
        const [header, payload, signature] = credential.slice(7).split('.');
        const expected = createHmac('sha256', signingKey).update(`${header}.${payload}`).digest('base64url');
        const authenticated =
          typeof signature === 'string' &&
          signature.length === expected.length &&
          timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
        if (earlyNext) {
          earlyNext = false;
          response.writeHead(authenticated ? 200 : 401, {
            ...cors,
            'content-type': 'application/json',
            'content-encoding': 'gzip',
            'content-length': encoded.length,
          });
          if (earlyStreamNext) {
            earlyStreamNext = false;
            response.write(encoded.subarray(0, 4));
            pendingBodies.push({ response, suffix: encoded.subarray(4) });
          } else {
            response.end(encoded);
          }
          // Deliberately answer from headers; own no asynchronous body reader.
          request.resume();
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
          chunks.push(Buffer.from(chunk));
        }
        const received = Buffer.concat(chunks);
        const parsed = JSON.parse(received.toString('utf8')) as { proofKind: string };
        firstBody ??= received;
        evidence.requestBytesEqual &&= received.equals(firstBody);
        evidence.requests += 1;
        if (parsed.proofKind === 'stream' || parsed.proofKind === 'outside-stream') {
          evidence.kindCounts.outside += 1;
          const fingerprint = profileRequestFingerprint(
            signingKey.toString('base64url'),
            {
              method: request.method ?? '',
              url: `https://${WS_HOST}${request.url ?? '/'}`,
              origin: typeof request.headers.origin === 'string' ? request.headers.origin : undefined,
              contentType:
                typeof request.headers['content-type'] === 'string' ? request.headers['content-type'] : undefined,
              authorization: request.headers.authorization,
              contentEncoding:
                typeof request.headers['content-encoding'] === 'string'
                  ? request.headers['content-encoding']
                  : undefined,
            },
            received,
          );
          if (firstOutsideFingerprint === fingerprint) {
            evidence.exactOutsideRepeats += 1;
          }
          firstOutsideFingerprint ??= fingerprint;
        } else if (parsed.proofKind === 'target') {
          evidence.kindCounts.target += 1;
        } else {
          evidence.kindCounts.other += 1;
        }

        evidence.bodyPreserved &&= received.equals(encodedBody(parsed.proofKind));
        evidence.authPreserved &&=
          credential === authorization &&
          request.headers['x-boardsesh-client'] === CLIENT &&
          request.headers['x-boardsesh-platform'] === 'web' &&
          (request.headers.cookie ?? '').includes(`owned-proof=${cookie}`);
        evidence.headerPolicyPreserved &&= request.headers['content-type'] === 'application/json';
        evidence.privateTagAbsent &&= !Object.keys(request.headers).some((name) => name.startsWith('x-boardsesh-e2e-'));
        if (response.writableEnded) {
          return;
        }
        let status = 200;
        if (!authenticated) {
          status = 401;
        } else if (parsed.proofKind === 'peer-error') {
          status = 503;
        }
        const plainOutside = parsed.proofKind === 'outside-stream';
        const responseBody = plainOutside ? Buffer.from(REPLY) : encoded;
        const prefixBytes = plainOutside ? 8 : 4;
        response.writeHead(status, {
          ...cors,
          ...(denyNext ? { 'access-control-allow-origin': 'https://other.boardsesh.test' } : {}),
          'content-type': 'application/json',
          ...(plainOutside ? {} : { 'content-encoding': 'gzip' }),
          'content-length': responseBody.length,
          'set-cookie': 'owned-reply=arrived; Domain=.boardsesh.test; Path=/; Secure; SameSite=Lax',
        });
        denyNext = false;
        if (parsed.proofKind === 'reset') {
          response.write(encoded.subarray(0, 4));
          response.destroy();
        } else if (parsed.proofKind === 'stream' || plainOutside) {
          response.write(responseBody.subarray(0, prefixBytes));
          pendingBodies.push({ response, suffix: responseBody.subarray(prefixBytes) });
        } else {
          response.end(responseBody);
        }
      });
      own(async () => {
        await new Promise<void>((resolve) => {
          upstream.close(() => resolve());
          upstream.closeAllConnections();
        });
      });
      const finishBodies = () => {
        for (const { response, suffix } of pendingBodies.splice(0)) {
          if (!response.destroyed && !response.writableEnded) {
            response.end(suffix);
          }
        }
      };
      own(async () => {
        finishBodies();
      });
      upstream.on('connection', (socket: Socket) => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
      upstream.listen(0, '127.0.0.1');
      await once(upstream, 'listening');
      const port = (upstream.address() as AddressInfo).port;
      const edge = await startEdge({
        ...certificate,
        upstreams: { [APP_HOST]: port, [WS_HOST]: port },
        reserveOwnedProfileRequest: (request) => holds.reserve(request),
      });
      own(async () => {
        await edge.close();
      });
      const controlServer = await startControlServer(
        new SetCookieLog(),
        new ServerSet([], directory),
        [],
        new ResponseHolds(),
        undefined,
        holds,
      );
      own(async () => {
        await new Promise<void>((resolve) => {
          controlServer.server.close(() => resolve());
          controlServer.server.closeAllConnections();
        });
      });
      const control: OwnedControllerControl = async <Result>(path: string, init?: RequestInit) => {
        const response = await fetch(`${controlServer.url}${path}`, {
          ...init,
          headers: { 'x-control-token': controlServer.token },
        });
        if (!response.ok) {
          throw new Error(`Transparent Profile control refused with status ${response.status}.`);
        }
        return (await response.json()) as Result;
      };
      const headers = {
        authorization,
        'x-boardsesh-client': CLIENT,
        'x-boardsesh-platform': 'web',
        'content-type': 'application/json',
      };
      const openPage = async () => {
        const context = await browser.newContext({ proxy: { server: edge.proxyServer }, ignoreHTTPSErrors: true });
        own(async () => {
          await context.close();
        });
        await context.addCookies([
          { name: 'owned-proof', value: cookie, domain: '.boardsesh.test', path: '/', secure: true },
        ]);
        await context.addInitScript((headers) => {
          const proof = window as unknown as BrowserProof;
          proof.ownedHeaders = headers;
          proof.ownedResults = {};
          proof.ownedAborts = {};
          proof.ownedPrefixes = {};
        }, headers);
        const page = await context.newPage();
        await page.goto(`${APP_ORIGIN}/profile`);
        return page;
      };
      const page = await openPage();
      await use({
        page,
        subject,
        holds,
        control,
        evidence,
        openPage,
        finishBodies,
        denyNext: () => {
          denyNext = true;
        },
        forgeNext: async (page) => {
          await page.evaluate(() => {
            (window as unknown as BrowserProof).ownedHeaders.authorization += 'invalid';
          });
        },
        earlyOriginal: async (outsideStream = false) => {
          const group = await control<{ id: string; key: string }>('/owned-profile-holds', {
            method: 'POST',
            body: JSON.stringify({ ...subject, purpose: 'cross-account-switch' }),
          });
          const body = encodedBody('early');
          const fingerprint = profileRequestFingerprint(
            group.key,
            {
              method: 'POST',
              url: `https://${WS_HOST}/graphql`,
              origin: APP_ORIGIN,
              authorization,
              contentType: 'application/json',
              contentEncoding: undefined,
            },
            body,
            'provisional',
          );
          if (outsideStream) {
            await control(`/owned-profile-holds/${group.id}/seal`, { method: 'POST' });
          } else {
            await control(`/owned-profile-holds/${group.id}/register`, {
              method: 'POST',
              body: JSON.stringify({ fingerprint, originalId: 1 }),
            });
          }
          earlyNext = true;
          earlyStreamNext = outsideStream;
          let responseSeen = false;
          let receivedBytes = 0;
          let outgoing: ReturnType<typeof httpsRequest>;
          const result = new Promise<{ status: number; body: string }>((resolve, reject) => {
            outgoing = httpsRequest(
              {
                hostname: '127.0.0.1',
                port: edge.appPort,
                servername: WS_HOST,
                ca: certificate.cert,
                path: '/graphql',
                method: 'POST',
                headers: {
                  ...headers,
                  host: WS_HOST,
                  origin: APP_ORIGIN,
                  cookie: `owned-proof=${cookie}`,
                  'content-length': body.length,
                },
              },
              (response) => {
                responseSeen = true;
                const chunks: Buffer[] = [];
                response.on('data', (chunk: Buffer) => {
                  receivedBytes += chunk.length;
                  chunks.push(chunk);
                });
                response.on('error', reject);
                response.on('end', () =>
                  resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('base64') }),
                );
              },
            );
            outgoing.on('error', reject);
            outgoing.write(body.subarray(0, 4));
          });
          void result.catch(() => undefined);
          own(async () => {
            outgoing.destroy();
            await Promise.allSettled([result]);
          });
          return {
            group,
            fingerprint,
            fullFingerprint: profileRequestFingerprint(
              group.key,
              {
                method: 'POST',
                url: `https://${WS_HOST}/graphql`,
                origin: APP_ORIGIN,
                authorization,
                contentType: 'application/json',
                contentEncoding: undefined,
              },
              body,
            ),
            result,
            responseSeen: () => responseSeen,
            receivedBytes: () => receivedBytes,
            finishUpload: () => outgoing.end(body.subarray(4)),
          };
        },
      });
    }),
});
async function start(page: Page, name: string, kind = 'target', badHeader = false) {
  await page.evaluate(
    ({ body, name, badHeader, kind }) => {
      const proof = window as unknown as BrowserProof;
      proof.ownedAborts[name] = new AbortController();
      proof.ownedResults[name] = fetch('https://ws.boardsesh.test/graphql', {
        method: 'POST',
        headers: { ...proof.ownedHeaders, ...(badHeader ? { 'x-owned-unapproved': 'blocked' } : {}) },
        credentials: 'include',
        body,
        signal: proof.ownedAborts[name].signal,
      })
        .then(async (response) => {
          if (kind !== 'outside-stream') {
            return { status: response.status, body: await response.text() };
          }
          if (!response.body) {
            throw new Error('The outside probe has no original response body.');
          }
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let text = '';
          for (;;) {
            const part = await reader.read();
            if (part.done) {
              break;
            }
            text += decoder.decode(part.value, { stream: true });
            if (text.length >= 8) {
              proof.ownedPrefixes[name] = text.slice(0, 8);
            }
          }
          text += decoder.decode();
          return { status: response.status, body: text };
        })
        .catch(() => ({ aborted: true as const }));
    },
    { body: encodedBody(kind).toString('utf8'), name, badHeader, kind },
  );
}
const result = (page: Page, name: string) =>
  page.evaluate((name) => (window as unknown as BrowserProof).ownedResults[name], name);

test('a never-navigated App page owns its first direct Profile document and exact original reply', async ({
  loopback,
}, testInfo) => {
  const page = await loopback.page.context().newPage();
  let mainNavigations = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      mainNavigations += 1;
    }
  });
  expect(page.url()).toBe('about:blank');
  await prepareAppPage(page);
  expect(page.url()).toBe('about:blank');
  expect(mainNavigations).toBe(0);
  expect(loopback.evidence.requests).toBe(0);
  const held = await armOwnedProfileReplies(page, loopback.control, loopback.subject, 'cross-account-switch');
  const failures: unknown[] = [];
  try {
    held.commitReload(await page.goto(`${APP_ORIGIN}/profile`, { waitUntil: 'commit' }));
    await start(page, 'first');
    await expect.poll(held.profileReady).toBe(true);
    expect(held.count()).toBe(1);
    expect(mainNavigations).toBe(1);
    await held.release();
    await held.delivered();
    expect(await result(page, 'first')).toEqual({ status: 200, body: REPLY });
    expect(loopback.evidence.requests).toBe(1);
    await testInfo.attach('first-profile-document', {
      contentType: 'application/json',
      body: JSON.stringify({
        preparedWithoutNavigation: true,
        mainNavigations,
        originalCount: held.count(),
        delivered: true,
      }),
    });
  } catch (failure) {
    failures.push(failure);
  } finally {
    await disposeOwnedProfileReplies([held], failures);
  }
});

test('protected arm refuses missing or invalid purpose without allocating a group', async ({ loopback }) => {
  for (const purpose of [undefined, '', 'control', null]) {
    await expect(
      loopback.control('/owned-profile-holds', {
        method: 'POST',
        body: JSON.stringify({ ...loopback.subject, purpose }),
      }),
    ).rejects.toThrow('status 400');
    expect(loopback.holds.size).toBe(0);
  }
});

for (const purpose of ['no-switch-control', 'cross-account-switch'] as const) {
  test(`late OTHER cannot replace pending admitted verification: ${purpose}`, async ({ loopback }, testInfo) => {
    let groupId: string | undefined;
    let verificationStarted = false;
    let finishVerification: () => void = () => undefined;
    const verification = new Promise<void>((resolve) => {
      finishVerification = resolve;
    });
    const control: OwnedControllerControl = async <Result>(path: string, init?: RequestInit) => {
      if (path.endsWith('/verify')) {
        verificationStarted = true;
        await verification;
      }
      const response = await loopback.control<Result>(path, init);
      if (path === '/owned-profile-holds') {
        groupId = (response as { id: string }).id;
      }
      return response;
    };
    const held = await armOwnedProfileReplies(loopback.page, control, loopback.subject, purpose);
    await withOwnedProfileProofResources(async (own) => {
      own(async () => {
        finishVerification();
        if (purpose === 'no-switch-control') {
          await held.dispose();
        } else {
          await expect(held.dispose()).rejects.toThrow();
        }
      });
      held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
      await start(loopback.page, 'target');
      await expect.poll(held.profileReady).toBe(true);
      await held.release();
      expect(await result(loopback.page, 'target')).toEqual({ status: 200, body: REPLY });
      await expect.poll(() => verificationStarted).toBe(true);
      let deliverySettled = false;
      const delivery = held.delivered();
      void delivery.then(
        () => {
          deliverySettled = true;
        },
        () => {
          deliverySettled = true;
        },
      );
      await start(loopback.page, 'late', 'peer-error');
      expect(await result(loopback.page, 'late')).toEqual({ status: 503, body: REPLY });
      const pending = groupId ? loopback.holds.status(groupId) : undefined;
      expect(pending).toMatchObject({ registered: 1, paired: 1, wireFinished: 1, verified: 0, arrivals: 2 });
      expect(held.count()).toBe(1);
      if (purpose === 'no-switch-control') {
        expect(pending?.failure).toBeNull();
        expect(deliverySettled).toBe(false);
        finishVerification();
        await delivery;
        expect(groupId ? loopback.holds.status(groupId) : undefined).toMatchObject({
          state: 'delivered',
          registered: 1,
          paired: 1,
          verified: 1,
          wireFinished: 1,
        });
      } else {
        expect(pending?.failure).toBe('unregistered-late-request');
        await expect(delivery).rejects.toThrow();
      }
      await testInfo.attach('purpose-pending-original-verification', {
        contentType: 'application/json',
        body: JSON.stringify({ purpose, pending, originalCount: held.count() }),
      });
    });
  });

  test(`late duplicate remains a failure before original terminal delivery: ${purpose}`, async ({ loopback }) => {
    let groupId: string | undefined;
    const control: OwnedControllerControl = async <Result>(path: string, init?: RequestInit) => {
      const response = await loopback.control<Result>(path, init);
      if (path === '/owned-profile-holds') {
        groupId = (response as { id: string }).id;
      }
      return response;
    };
    const held = await armOwnedProfileReplies(loopback.page, control, loopback.subject, purpose);
    await withOwnedProfileProofResources(async (own) => {
      own(async () => {
        await expect(held.dispose()).rejects.toThrow();
      });
      held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
      await start(loopback.page, 'target');
      await expect.poll(held.profileReady).toBe(true);
      await held.release();
      expect(await result(loopback.page, 'target')).toEqual({ status: 200, body: REPLY });
      await start(loopback.page, 'duplicate');
      await expect
        .poll(() => (groupId ? loopback.holds.status(groupId)?.failure : undefined))
        .toBe('duplicate-fingerprint');
      await expect(held.delivered()).rejects.toThrow();
      expect(held.count()).toBe(1);
    });
  });

  test(`an admitted canceled peer cannot satisfy terminal delivery: ${purpose}`, async ({ loopback }) => {
    const held = await armOwnedProfileReplies(loopback.page, loopback.control, loopback.subject, purpose);
    await withOwnedProfileProofResources(async (own) => {
      own(async () => {
        await expect(held.dispose()).rejects.toThrow();
      });
      held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
      await start(loopback.page, 'target');
      await expect.poll(held.profileReady).toBe(true);
      await start(loopback.page, 'peer', 'stream');
      await expect.poll(() => loopback.evidence.requests).toBe(2);
      await held.release();
      expect(await result(loopback.page, 'target')).toEqual({ status: 200, body: REPLY });
      await loopback.page.evaluate(() => {
        (window as unknown as BrowserProof).ownedAborts.peer!.abort();
      });
      expect(await result(loopback.page, 'peer')).toEqual({ aborted: true });
      await expect(held.delivered()).rejects.toThrow();
      expect(held.count()).toBe(2);
    });
  });
}

test('one original browser Profile keeps encoded bytes, cookies and auth, with complete upstream-END readiness', async ({
  loopback,
}) => {
  const { page, subject, control } = loopback;
  const held = await armOwnedProfileReplies(page, control, subject, 'cross-account-switch');
  let original: Request | undefined;
  let finished = false;
  page.on('request', (request) => {
    if (request.method() === 'POST') {
      original = request;
    }
  });
  page.on('requestfinished', (request) => {
    if (request === original) {
      finished = true;
    }
  });
  const failures: unknown[] = [];
  try {
    held.commitReload(await page.reload({ waitUntil: 'commit' }));
    await start(page, 'profile', 'stream');
    await expect.poll(() => loopback.evidence.requests).toBe(1);
    expect(await held.profileReady()).toBe(false);
    expect(finished).toBe(false);
    expect((await page.context().cookies()).some((cookie) => cookie.name === 'owned-reply')).toBe(false);
    loopback.finishBodies();
    await expect.poll(held.profileReady).toBe(true);
    expect(finished).toBe(false);
    await held.release();
    await held.delivered();
    expect(await result(page, 'profile')).toEqual({ status: 200, body: REPLY });
    expect(finished).toBe(true);
    expect(loopback.evidence).toMatchObject({
      bodyPreserved: true,
      authPreserved: true,
      headerPolicyPreserved: true,
      privateTagAbsent: true,
    });
    expect((await page.context().cookies()).some((cookie) => cookie.name === 'owned-reply')).toBe(true);
  } catch (failure) {
    failures.push(failure);
  } finally {
    await disposeOwnedProfileReplies([held], failures);
  }
});

test('registration race is joined, non200 sibling bytes survive, and later documents stay outside the cohort', async ({
  loopback,
}) => {
  let registrations = 0;
  let finishRegistration: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    finishRegistration = resolve;
  });
  const control: OwnedControllerControl = async <Result>(path: string, init?: RequestInit) => {
    if (path.endsWith('/register') && ++registrations === 2) {
      await wait;
    }
    return loopback.control<Result>(path, init);
  };
  const held = await armOwnedProfileReplies(loopback.page, control, loopback.subject, 'cross-account-switch');
  const failures: unknown[] = [];
  try {
    held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
    await start(loopback.page, 'target');
    await expect.poll(held.profileReady).toBe(true);
    await start(loopback.page, 'peer', 'peer-error');
    await expect.poll(() => registrations).toBe(2);
    let released = false;
    const release = held.release().then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);
    finishRegistration();
    await release;
    await held.delivered();
    expect(await result(loopback.page, 'peer')).toEqual({ status: 503, body: REPLY });
    await loopback.page.reload();
    await start(loopback.page, 'later');
    expect(await result(loopback.page, 'later')).toEqual({ status: 200, body: REPLY });
    expect(held.count()).toBe(2);
  } catch (failure) {
    failures.push(failure);
  } finally {
    finishRegistration();
    await disposeOwnedProfileReplies([held], failures);
  }
});

test('existing initial Profile supplies the stable selector and history never grants a document', async ({
  loopback,
}) => {
  const observed = observeOwnedProfileSubject(loopback.page, loopback.subject.userId);
  await start(loopback.page, 'baseline');
  await result(loopback.page, 'baseline');
  expect(await observed.finish()).toEqual(loopback.subject);
  const held = await armOwnedProfileReplies(loopback.page, loopback.control, loopback.subject, 'cross-account-switch');
  const failures: unknown[] = [];
  try {
    held.commitReload(await loopback.page.goto(`${APP_ORIGIN}/redirect`, { waitUntil: 'commit' }));
    await loopback.page.evaluate(() => {
      history.pushState({}, '', '/profile?proof=1');
      history.replaceState({}, '', '/profile');
    });
    await start(loopback.page, 'target');
    await expect.poll(held.profileReady).toBe(true);
    await held.release();
    await held.delivered();
  } catch (failure) {
    failures.push(failure);
  } finally {
    await disposeOwnedProfileReplies([held], failures);
  }
});

test('fresh-context original browser CORS policies survive accepted, denied-origin and unapproved-JS-header traffic', async ({
  loopback,
}, testInfo) => {
  await start(loopback.page, 'baseline');
  expect(await result(loopback.page, 'baseline')).toEqual({ status: 200, body: REPLY });
  expect(loopback.evidence.preflights).toBe(1);
  const page = await loopback.openPage();
  const held = await armOwnedProfileReplies(page, loopback.control, loopback.subject, 'cross-account-switch');
  const failures: unknown[] = [];
  try {
    held.commitReload(await page.reload({ waitUntil: 'commit' }));
    await start(page, 'accepted');
    await expect.poll(held.profileReady).toBe(true);
    await held.release();
    await held.delivered();
    expect(await result(page, 'accepted')).toEqual({ status: 200, body: REPLY });
  } catch (failure) {
    failures.push(failure);
  } finally {
    await disposeOwnedProfileReplies([held], failures);
  }
  const deniedPage = await loopback.openPage();
  const denied = await armOwnedProfileReplies(deniedPage, loopback.control, loopback.subject, 'cross-account-switch');
  try {
    denied.commitReload(await deniedPage.reload({ waitUntil: 'commit' }));
    loopback.denyNext();
    await start(deniedPage, 'denied');
    await expect.poll(denied.profileReady).toBe(true);
    await denied.release();
    expect(await result(deniedPage, 'denied')).toEqual({ aborted: true });
    await expect(denied.delivered()).rejects.toThrow();
  } finally {
    await expect(denied.dispose()).rejects.toThrow();
  }
  const badBaseline = await loopback.openPage();
  await start(badBaseline, 'bad', 'target', true);
  expect(await result(badBaseline, 'bad')).toEqual({ aborted: true });
  const badPage = await loopback.openPage();
  const bad = await armOwnedProfileReplies(badPage, loopback.control, loopback.subject, 'cross-account-switch');
  try {
    bad.commitReload(await badPage.reload({ waitUntil: 'commit' }));
    await start(badPage, 'bad', 'target', true);
    expect(await result(badPage, 'bad')).toEqual({ aborted: true });
    await expect(bad.release()).rejects.toThrow();
  } finally {
    await expect(bad.dispose()).rejects.toThrow();
  }
  expect(loopback.evidence).toMatchObject({
    requests: 3,
    preflights: 5,
    bodyPreserved: true,
    requestBytesEqual: true,
    authPreserved: true,
    headerPolicyPreserved: true,
    privateTagAbsent: true,
  });
  await testInfo.attach('no-route-cors-controls', {
    contentType: 'application/json',
    body: JSON.stringify({
      freshContexts: 5,
      baselineAccepted: true,
      ownedAccepted: true,
      ownedDeniedOriginRejected: true,
      baselineUnapprovedHeaderRejected: true,
      ownedUnapprovedHeaderRejected: true,
      ...loopback.evidence,
    }),
  });
});

test('forged selector claims cannot replace actual upstream authentication', async ({ loopback }) => {
  const held = await armOwnedProfileReplies(loopback.page, loopback.control, loopback.subject, 'cross-account-switch');
  held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
  await loopback.forgeNext(loopback.page);
  await start(loopback.page, 'forged');
  await expect
    .poll(async () => {
      try {
        await held.profileReady();
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
  await expect(held.release()).rejects.toThrow();
  await expect(held.dispose()).rejects.toThrow();
});

test('early upstream200+END emits no headers until the original upload fingerprint and cohort release', async ({
  loopback,
}, testInfo) => {
  const early = await loopback.earlyOriginal();
  await expect.poll(() => loopback.holds.status(early.group.id)?.arrivals).toBe(1);
  await expect
    .poll(() => {
      const snapshot = loopback.holds.status(early.group.id);
      if (snapshot?.failure) {
        throw new Error(`Early original proof: ${snapshot.failure}.`);
      }
      return snapshot?.responseEnded;
    })
    .toBe(1);
  expect(loopback.holds.status(early.group.id)?.profileHolding).toBe(0);
  expect(early.responseSeen()).toBe(false);
  early.finishUpload();
  await expect.poll(() => loopback.holds.status(early.group.id)?.profileHolding).toBe(1);
  const heldSnapshot = loopback.holds.status(early.group.id);
  expect(heldSnapshot).toMatchObject({
    registered: 1,
    paired: 1,
    profileHolding: 1,
    responseEnded: 1,
    uploadsEnded: 1,
    uploadedBytes: encodedBody('early').length,
    verified: 0,
    wireFinished: 0,
  });
  expect(early.responseSeen()).toBe(false);
  await loopback.control(`/owned-profile-holds/${early.group.id}/seal`, { method: 'POST' });
  await loopback.control(`/owned-profile-holds/${early.group.id}/release`, { method: 'POST' });
  expect(await early.result).toEqual({ status: 200, body: gzipSync(REPLY).toString('base64') });
  await loopback.control(`/owned-profile-holds/${early.group.id}/verify`, {
    method: 'POST',
    body: JSON.stringify({ provisional: early.fingerprint, full: early.fullFingerprint, originalId: 1 }),
  });
  const verifiedSnapshot = loopback.holds.status(early.group.id);
  expect(verifiedSnapshot).toMatchObject({ verified: 1, wireFinished: 1 });
  await loopback.control(`/owned-profile-holds/${early.group.id}/delivered`, { method: 'POST' });
  const terminalSnapshot = loopback.holds.status(early.group.id);
  expect(terminalSnapshot?.state).toBe('delivered');
  await testInfo.attach('early-complete-edge-identity', {
    contentType: 'application/json',
    body: JSON.stringify({
      heldSnapshot,
      verifiedSnapshot,
      terminalSnapshot,
      upstreamCompleteBodyReads: loopback.evidence.requests,
    }),
  });
  await loopback.control(`/owned-profile-holds/${early.group.id}/cancel`, { method: 'POST' });
});

test('abort/reset cannot become successful original delivery and all owned resources close', async ({ loopback }) => {
  const held = await armOwnedProfileReplies(loopback.page, loopback.control, loopback.subject, 'cross-account-switch');
  held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
  await start(loopback.page, 'reset', 'reset');
  await expect
    .poll(async () => {
      try {
        await held.profileReady();
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
  await expect(held.dispose()).rejects.toThrow();
  expect(loopback.holds.size).toBe(0);
});

test('provisional original request metadata is available before the response in both engines', async ({
  loopback,
}, testInfo) => {
  let observed: Record<string, boolean> | undefined;
  loopback.page.on('request', (request) => {
    if (request.url() !== `https://${WS_HOST}/graphql` || request.method() !== 'POST') {
      return;
    }
    const headers = request.headers();
    const subject = profileRequestSubject(headers.authorization);
    observed = {
      originPresent: typeof headers.origin === 'string',
      originMatches: headers.origin === APP_ORIGIN,
      contentTypePresent: headers['content-type'] === 'application/json',
      authorizationSubjectMatches:
        subject?.userId === loopback.subject.userId && subject.sessionId === loopback.subject.sessionId,
      bodyAvailable: request.postDataBuffer() !== null,
    };
  });
  await start(loopback.page, 'provisional');
  await result(loopback.page, 'provisional');
  await testInfo.attach('provisional-fixed-booleans', {
    contentType: 'application/json',
    body: JSON.stringify(observed),
  });
  expect(observed).toMatchObject({
    contentTypePresent: true,
    authorizationSubjectMatches: true,
    bodyAvailable: true,
  });
});

for (const finalOrigin of ['missing', 'wrong'] as const) {
  test(`full actual-Origin ${finalOrigin} refuses terminal delivery after provisional ready`, async ({
    loopback,
  }, testInfo) => {
    let groupId: string | undefined;
    const control: OwnedControllerControl = async <Result>(path: string, init?: RequestInit) => {
      const response = await loopback.control<Result>(path, init);
      if (path === '/owned-profile-holds') {
        groupId = (response as { id: string }).id;
      }
      return response;
    };
    loopback.page.on('request', (request) => {
      if (request.url() !== `https://${WS_HOST}/graphql` || request.method() !== 'POST') {
        return;
      }
      const actualHeaders = request.allHeaders.bind(request);
      // Fault injection changes only the observer's final metadata, never traffic.
      request.allHeaders = async () => {
        const headers = { ...(await actualHeaders()) };
        if (finalOrigin === 'missing') {
          delete headers.origin;
        } else {
          headers.origin = 'https://other.boardsesh.test';
        }
        return headers;
      };
    });
    const held = await armOwnedProfileReplies(loopback.page, control, loopback.subject, 'cross-account-switch');
    await withOwnedProfileProofResources(async (own) => {
      own(async () => {
        await expect(held.dispose()).rejects.toThrow();
      });
      held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
      await start(loopback.page, 'target');
      await expect.poll(held.profileReady).toBe(true);
      await held.release();
      expect(await result(loopback.page, 'target')).toEqual({ status: 200, body: REPLY });
      await expect(held.delivered()).rejects.toThrow('metadata or encoded body');
      const snapshot = groupId ? loopback.holds.status(groupId) : undefined;
      expect(snapshot).toMatchObject({ verified: 0, wireFinished: 1 });
      await testInfo.attach('rejected-final-origin', {
        contentType: 'application/json',
        body: JSON.stringify({ finalOrigin, ...snapshot }),
      });
    });
  });
}

test('cancel joins a selected upload prefix and early response before returning its ACK', async ({ loopback }) => {
  const early = await loopback.earlyOriginal();
  await expect.poll(() => loopback.holds.status(early.group.id)?.responseEnded).toBe(1);
  expect(loopback.holds.status(early.group.id)).toMatchObject({ uploadsEnded: 0, uploadedBytes: 4, paired: 0 });
  await loopback.control(`/owned-profile-holds/${early.group.id}/cancel`, { method: 'POST' });
  await expect(early.result).rejects.toThrow();
  expect(loopback.holds.size).toBe(0);
  await start(loopback.page, 'ordinaryAfterCancel');
  expect(await result(loopback.page, 'ordinaryAfterCancel')).toEqual({ status: 200, body: REPLY });
});

test('disposal stops a stalled selected outside response and keeps the caller context usable', async ({
  loopback,
}, testInfo) => {
  let groupId: string | undefined;
  let outsideStatus: number | undefined;
  const control: OwnedControllerControl = async <Result>(path: string, init?: RequestInit) => {
    const response = await loopback.control<Result>(path, init);
    if (path === '/owned-profile-holds') {
      groupId = (response as { id: string }).id;
    }
    return response;
  };
  type BrowserResponse = NonNullable<Awaited<ReturnType<Page['reload']>>>;
  const onResponse = (response: BrowserResponse) => {
    if (response.request().postDataBuffer()?.equals(encodedBody('outside-stream'))) {
      outsideStatus = response.status();
    }
  };
  loopback.page.on('response', onResponse);
  const held = await armOwnedProfileReplies(loopback.page, control, loopback.subject, 'cross-account-switch');
  await withOwnedProfileProofResources(async (own) => {
    own(async () => {
      loopback.page.off('response', onResponse);
    });
    own(async () => {
      await expect(held.dispose()).rejects.toThrow();
    });
    held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
    await start(loopback.page, 'target');
    await expect.poll(held.profileReady).toBe(true);
    await held.release();
    expect(await result(loopback.page, 'target')).toEqual({ status: 200, body: REPLY });
    await expect.poll(() => (groupId ? loopback.holds.status(groupId)?.verified : 0)).toBe(1);
    await start(loopback.page, 'outside', 'outside-stream');
    await expect.poll(() => outsideStatus).toBe(200);
    await expect
      .poll(() => loopback.page.evaluate(() => (window as unknown as BrowserProof).ownedPrefixes.outside))
      .toBe(REPLY.slice(0, 8));
    const beforeCancel = groupId ? loopback.holds.status(groupId) : undefined;
    expect(beforeCancel).toMatchObject({ failure: 'unregistered-late-request', uploadsEnded: 2, responseEnded: 1 });
    await expect(held.dispose()).rejects.toThrow();
    expect(loopback.holds.size).toBe(0);
    expect(await result(loopback.page, 'outside')).toEqual({ aborted: true });
    expect(loopback.evidence.kindCounts).toEqual({ target: 1, outside: 1, other: 0 });
    expect(loopback.evidence.exactOutsideRepeats).toBe(0);
    await start(loopback.page, 'ordinaryAfterCancel');
    expect(await result(loopback.page, 'ordinaryAfterCancel')).toEqual({ status: 200, body: REPLY });
    await testInfo.attach('outside-stream-cancel-proof', {
      contentType: 'application/json',
      body: JSON.stringify({
        beforeCancel,
        outsideStatus,
        prefixObserved: REPLY.slice(0, 8).length,
        kinds: loopback.evidence.kindCounts,
        exactOutsideRepeats: loopback.evidence.exactOutsideRepeats,
        remainingGroups: loopback.holds.size,
      }),
    });
  });
});

test('outside gzip buffered prefix and streamed suffix preserve exact encoded bytes and browser decoded body', async ({
  loopback,
}, testInfo) => {
  const raw = await loopback.earlyOriginal(true);
  await expect.poll(() => loopback.holds.status(raw.group.id)?.responseBytes).toBe(4);
  expect(loopback.holds.status(raw.group.id)).toMatchObject({ uploadsEnded: 0, responseEnded: 0 });
  expect(raw.responseSeen()).toBe(false);
  raw.finishUpload();
  await expect.poll(() => raw.responseSeen()).toBe(true);
  await expect.poll(() => raw.receivedBytes()).toBe(4);
  expect(loopback.holds.status(raw.group.id)).toMatchObject({
    uploadsEnded: 1,
    responseEnded: 0,
    failure: 'unregistered-late-request',
  });
  loopback.finishBodies();
  const encodedReply = await raw.result;
  expect(encodedReply).toEqual({ status: 200, body: gzipSync(REPLY).toString('base64') });
  await loopback.control(`/owned-profile-holds/${raw.group.id}/cancel`, { method: 'POST' });

  let outsideStatus: number | undefined;
  type BrowserResponse = NonNullable<Awaited<ReturnType<Page['reload']>>>;
  const onResponse = (response: BrowserResponse) => {
    if (response.request().postDataBuffer()?.equals(encodedBody('stream'))) {
      outsideStatus = response.status();
    }
  };
  loopback.page.on('response', onResponse);
  const held = await armOwnedProfileReplies(loopback.page, loopback.control, loopback.subject, 'cross-account-switch');
  await withOwnedProfileProofResources(async (own) => {
    own(async () => {
      loopback.page.off('response', onResponse);
    });
    own(async () => {
      await expect(held.dispose()).rejects.toThrow();
    });
    held.commitReload(await loopback.page.reload({ waitUntil: 'commit' }));
    await start(loopback.page, 'target');
    await expect.poll(held.profileReady).toBe(true);
    await held.release();
    expect(await result(loopback.page, 'target')).toEqual({ status: 200, body: REPLY });
    await start(loopback.page, 'outsideComplete', 'stream');
    await expect.poll(() => outsideStatus).toBe(200);
    loopback.finishBodies();
    expect(await result(loopback.page, 'outsideComplete')).toEqual({ status: 200, body: REPLY });
    await expect(held.delivered()).rejects.toThrow();
    await testInfo.attach('outside-gzip-byte-equality', {
      contentType: 'application/json',
      body: JSON.stringify({
        encodedBytes: gzipSync(REPLY).length,
        rawBodyEqual: encodedReply.body === gzipSync(REPLY).toString('base64'),
        rawStatus: encodedReply.status,
        originalBrowserStatus: outsideStatus,
        exactOutsideRepeats: loopback.evidence.exactOutsideRepeats,
      }),
    });
  });
});
