import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { resolve } from 'node:path';
import { test as base, expect, type BrowserContext, type Page, type Request } from '@playwright/test';
import { edgeFetch, OWNED_CONTROLLER_HOLD_HEADER, startEdge } from '../../partner-oauth-e2e/edge';
import { createCertificate } from './certificate';
import { ResponseHolds, SetCookieLog, startControlServer } from './control-server';
import { armOwnedControllerReply, type OwnedControllerControl } from './owned-controller-reply';
import { OwnedControllerHolds } from './owned-response-holds';
import { ServerSet } from './servers';
import { WWW_HOST, WWW_ORIGIN } from './stack';

interface BrowserProof extends Window {
  ownedAbort: AbortController;
  ownedResult: Promise<{ status: number; body: string } | { aborted: true }>;
}

const body = (kind: string) => JSON.stringify({ controllerId: 'owned-controller', kind });

const test = base.extend<{
  loopback: {
    holds: OwnedControllerHolds;
    control: OwnedControllerControl;
    openPage(): Promise<Page>;
    evidence: { mutations: number; bodyPreserved: boolean; authPreserved: boolean; tagAbsent: boolean };
    answerLate(): void;
    leases: string[];
    sendTagged(tag: string, kind?: string, method?: string): Promise<Response>;
  };
}>({
  loopback: async ({ browser }, use, testInfo) => {
    const artifacts = resolve(__dirname, '../../../../.boardsesh/held-delete-artifacts');
    mkdirSync(artifacts, { recursive: true });
    const directory = mkdtempSync(resolve(artifacts, 'loopback-'));
    const certificate = createCertificate(directory);
    const holds = new OwnedControllerHolds();
    const authorization = `Bearer ${randomUUID()}`;
    const viewer = randomUUID();
    const cookie = randomUUID();
    const contexts: BrowserContext[] = [];
    const sockets = new Set<Socket>();
    const pendingBodies: ServerResponse[] = [];
    const lateHeaders: ServerResponse[] = [];
    const leases: string[] = [];
    const evidence = { mutations: 0, bodyPreserved: true, authPreserved: true, tagAbsent: true };
    const upstream = createServer(async (request, response) => {
      if (request.method !== 'DELETE' || !(request.url ?? '').startsWith('/api/internal/controllers')) {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end('<!doctype html><title>Owned DELETE proof</title>');
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk));
      }
      const received = Buffer.concat(chunks).toString('utf8');
      const parsed = JSON.parse(received) as { kind: string; controllerId: string };
      evidence.mutations += 1;
      evidence.bodyPreserved &&= received === body(parsed.kind);
      evidence.authPreserved &&=
        request.headers.authorization === authorization &&
        request.headers['x-boardsesh-expected-viewer'] === viewer &&
        (request.headers.cookie ?? '').includes(`owned-proof=${cookie}`);
      evidence.tagAbsent &&= request.headers[OWNED_CONTROLLER_HOLD_HEADER] === undefined;
      if (parsed.kind === 'late') {
        lateHeaders.push(response);
        return;
      }
      if (parsed.kind === 'non-200') {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end('{"original":"unavailable"}');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      if (parsed.kind === 'stream') {
        response.write('{"original":');
        pendingBodies.push(response);
      } else {
        response.end('{"original":true}');
      }
    });
    upstream.on('connection', (socket: Socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const edge = await startEdge({
      ...certificate,
      upstreams: { [WWW_HOST]: (upstream.address() as AddressInfo).port },
      reserveOwnedRequest: (request, tag) => holds.reserve(request, tag),
    });
    const controlServer = await startControlServer(
      new SetCookieLog(),
      new ServerSet([], directory),
      [],
      new ResponseHolds(),
      holds,
    );
    const control: OwnedControllerControl = async <Result>(path: string, init?: RequestInit) => {
      const response = await fetch(`${controlServer.url}${path}`, {
        ...init,
        headers: { 'x-control-token': controlServer.token },
      });
      if (!response.ok) {
        throw new Error(`Owned control refused with status ${response.status}.`);
      }
      const result = (await response.json()) as Result;
      if (path === '/owned-controller-holds') {
        leases.push((result as { id: string }).id);
      }
      return result;
    };
    const send = edgeFetch(edge.appPort, certificate.cert.toString(), [WWW_HOST]);
    try {
      await use({
        holds,
        control,
        evidence,
        leases,
        answerLate: () => {
          for (const response of lateHeaders.splice(0)) {
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end('{"original":true}');
          }
        },
        sendTagged: (tag, kind = 'complete', method = 'DELETE') =>
          send(`${WWW_ORIGIN}/api/internal/controllers`, {
            method,
            headers: {
              [OWNED_CONTROLLER_HOLD_HEADER]: tag,
              'content-type': 'application/json',
              authorization,
              'x-boardsesh-expected-viewer': viewer,
              cookie: `owned-proof=${cookie}`,
            },
            body: body(kind),
          }),
        openPage: async () => {
          const context = await browser.newContext({ proxy: { server: edge.proxyServer }, ignoreHTTPSErrors: true });
          contexts.push(context);
          await context.addCookies([{ name: 'owned-proof', value: cookie, url: WWW_ORIGIN, secure: true }]);
          const page = await context.newPage();
          await page.goto(WWW_ORIGIN);
          await page.evaluate(
            ({ authorization, viewer }) => {
              (window as unknown as { ownedHeaders: Record<string, string> }).ownedHeaders = {
                authorization,
                'x-boardsesh-expected-viewer': viewer,
                'content-type': 'application/json',
              };
            },
            { authorization, viewer },
          );
          return page;
        },
      });
    } finally {
      holds.cancelAll();
      for (const response of [...pendingBodies, ...lateHeaders]) {
        response.end('true}');
      }
      await Promise.all(contexts.map((context) => context.close()));
      await edge.close();
      await new Promise<void>((resolve) => {
        controlServer.server.close(() => resolve());
        controlServer.server.closeAllConnections();
      });
      await new Promise<void>((resolve) => {
        upstream.close(() => resolve());
        upstream.closeAllConnections();
      });
      await expect.poll(() => sockets.size).toBe(0);
      expect(holds.size).toBe(0);
      await testInfo.attach('owned-delivery-safe-evidence', {
        contentType: 'application/json',
        body: JSON.stringify({ ...evidence, remainingLeases: holds.size, remainingUpstreamSockets: sockets.size }),
      });
      rmSync(directory, { recursive: true, force: true });
    }
  },
});

async function startDelete(page: Page, kind: string): Promise<void> {
  await page.evaluate((requestBody) => {
    const proof = window as unknown as BrowserProof & { ownedHeaders: Record<string, string> };
    proof.ownedAbort = new AbortController();
    proof.ownedResult = fetch('/api/internal/controllers', {
      method: 'DELETE',
      headers: proof.ownedHeaders,
      credentials: 'include',
      body: requestBody,
      signal: proof.ownedAbort.signal,
    }).then(
      async (response) => ({ status: response.status, body: await response.text() }),
      () => ({ aborted: true as const }),
    );
    // A rejection while reading an aborted streaming body is evidence, not an
    // unhandled page error that could interfere with the delivery assertion.
    proof.ownedResult = proof.ownedResult.catch(() => ({ aborted: true as const }));
  }, body(kind));
}

test('one original DELETE stays pending until release, then finishes in browser and edge', async ({
  loopback,
}, testInfo) => {
  const page = await loopback.openPage();
  let original: Request | undefined;
  let exactResponse = false;
  let exactFinished = false;
  page.on('request', (request) => {
    if (request.method() === 'DELETE') {
      expect(original).toBeUndefined();
      original = request;
    }
  });
  page.on('response', (response) => {
    if (response.request() === original) {
      exactResponse = response.status() === 200;
    }
  });
  page.on('requestfinished', (request) => {
    if (request === original) {
      exactFinished = true;
    }
  });
  const held = await armOwnedControllerReply(page, loopback.control);
  try {
    await startDelete(page, 'complete');
    await expect.poll(held.count).toBe(1);
    expect(loopback.evidence).toEqual({ mutations: 1, bodyPreserved: true, authPreserved: true, tagAbsent: true });
    expect(exactResponse).toBe(false);
    expect(exactFinished).toBe(false);
    await held.release();
    await held.delivered();
    expect(await page.evaluate(() => (window as unknown as BrowserProof).ownedResult)).toEqual({
      status: 200,
      body: '{"original":true}',
    });
    expect(exactResponse).toBe(true);
    expect(exactFinished).toBe(true);
    expect(loopback.holds.status(loopback.leases[0])?.state).toBe('wire-finished');
    await testInfo.attach('exact-original-delivery', {
      contentType: 'application/json',
      body: JSON.stringify({
        exactResponse,
        exactFinished,
        wireFinished: true,
        mutations: loopback.evidence.mutations,
      }),
    });
  } finally {
    await held.dispose();
  }
  expect(loopback.holds.size).toBe(0);
});

test('abort while held is a sticky delivery failure', async ({ loopback }) => {
  const page = await loopback.openPage();
  const held = await armOwnedControllerReply(page, loopback.control);
  try {
    await startDelete(page, 'complete');
    await expect.poll(held.count).toBe(1);
    const failed = page.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'DELETE' });
    await page.evaluate(() => (window as unknown as BrowserProof).ownedAbort.abort());
    await failed;
    await expect(held.delivered()).rejects.toThrow(/browser-request-failed|response-closed/);
    await expect(held.release()).rejects.toThrow(/browser-request-failed|response-closed/);
    expect(loopback.evidence.mutations).toBe(1);
  } finally {
    await held.dispose();
  }
  await expect(held.delivered()).rejects.toThrow(/browser-request-failed|response-closed/);
});

test('abort after release and response headers cannot become body completion', async ({ loopback }) => {
  const page = await loopback.openPage();
  const held = await armOwnedControllerReply(page, loopback.control);
  let finished = false;
  page.on('requestfinished', (request) => {
    if (request.method() === 'DELETE') {
      finished = true;
    }
  });
  try {
    await startDelete(page, 'stream');
    await expect.poll(held.count).toBe(1);
    const response = page.waitForResponse((reply) => reply.request().method() === 'DELETE' && reply.status() === 200);
    await held.release();
    await response;
    expect(finished).toBe(false);
    const failed = page.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'DELETE' });
    await page.evaluate(() => (window as unknown as BrowserProof).ownedAbort.abort());
    await failed;
    await expect(held.delivered()).rejects.toThrow(/browser-request-failed|response-closed/);
    expect(finished).toBe(false);
    expect(loopback.evidence.mutations).toBe(1);
  } finally {
    await held.dispose();
  }
});

test('a late earlier response cannot complete a newer released streaming request', async ({ loopback }) => {
  const firstPage = await loopback.openPage();
  const first = await armOwnedControllerReply(firstPage, loopback.control);
  const secondPage = await loopback.openPage();
  let second: Awaited<ReturnType<typeof armOwnedControllerReply>> | undefined;
  try {
    await startDelete(firstPage, 'late');
    await expect.poll(() => loopback.holds.status(loopback.leases[0])?.state).toBe('claimed');
    second = await armOwnedControllerReply(secondPage, loopback.control);
    await startDelete(secondPage, 'stream');
    await expect.poll(second.count).toBe(1);
    expect(await first.count()).toBe(0);
    const secondHeaders = secondPage.waitForResponse((response) => response.request().method() === 'DELETE');
    await second.release();
    await secondHeaders;
    let secondSettled = false;
    const secondDelivery = second.delivered().finally(() => {
      secondSettled = true;
    });
    // Observe rejection now, even though the explicit assertion follows the abort.
    void secondDelivery.catch(() => undefined);
    loopback.answerLate();
    await expect.poll(first.count).toBe(1);
    await first.release();
    await first.delivered();
    expect(secondSettled).toBe(false);
    expect(loopback.holds.status(loopback.leases[1])?.state).toBe('releasing');
    const failed = secondPage.waitForEvent('requestfailed', { predicate: (request) => request.method() === 'DELETE' });
    await secondPage.evaluate(() => (window as unknown as BrowserProof).ownedAbort.abort());
    await failed;
    await expect(secondDelivery).rejects.toThrow(/browser-request-failed|response-closed/);
    expect(loopback.evidence.mutations).toBe(2);
  } finally {
    await first.dispose();
    await second?.dispose();
  }
});

test('edge rejects unknown, wrong-target and duplicate tags before another upstream mutation', async ({ loopback }) => {
  const unknown = await loopback.sendTagged('x'.repeat(32));
  expect(unknown.status).toBe(409);
  const wrong = await loopback.control<{ id: string; tag: string }>('/owned-controller-holds', { method: 'POST' });
  expect((await loopback.sendTagged(wrong.tag, 'complete', 'POST')).status).toBe(409);
  expect(loopback.holds.status(wrong.id)?.failure).toBe('wrong-target');
  expect(loopback.evidence.mutations).toBe(0);
  const duplicate = await loopback.control<{ id: string; tag: string }>('/owned-controller-holds', { method: 'POST' });
  const original = loopback.sendTagged(duplicate.tag);
  await expect.poll(() => loopback.holds.status(duplicate.id)?.state).toBe('holding');
  expect((await loopback.sendTagged(duplicate.tag)).status).toBe(409);
  expect((await original).status).toBe(200);
  expect(loopback.holds.status(duplicate.id)?.failure).toBe('duplicate-request');
  expect(loopback.evidence.mutations).toBe(1);
});

test('edge preserves a non-200 response while the lease stays failed', async ({ loopback }) => {
  const lease = await loopback.control<{ id: string; tag: string }>('/owned-controller-holds', { method: 'POST' });
  const response = await loopback.sendTagged(lease.tag, 'non-200');
  expect(response.status).toBe(503);
  expect(await response.text()).toBe('{"original":"unavailable"}');
  expect(loopback.holds.status(lease.id)).toEqual({ state: 'failed', failure: 'upstream-status' });
});
