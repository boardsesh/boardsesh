import type { ServerResponse } from 'node:http';
import { gzipSync, constants } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { captureNativeSilentHttp } from '../../packages/web/partner-oauth-e2e/native-silent-http';
import { createNativePeer, waitUntil } from './fixtures/native-silent-peer';

type Context = Parameters<typeof captureNativeSilentHttp>[0]['context'];
type Cookie = Awaited<ReturnType<Context['cookies']>>[number];
type Update = Parameters<Context['addCookies']>[0][number];
const targetURL = 'https://api.boardsesh.com/api/auth/oauth2/authorize?state=synthetic-state';
const userAgent = 'native-silent-owned-test';

function cookieContext(seeds: Cookie[] = []) {
  const updates: Update[][] = [];
  let reads = 0;
  let closes = 0;
  const context = {
    cookies: async () => {
      reads += 1;
      return seeds;
    },
    addCookies: async (received: Update[]) => {
      updates.push(received);
    },
    close: async () => {
      closes += 1;
    },
  };
  return {
    context,
    updates,
    get reads() {
      return reads;
    },
    get closes() {
      return closes;
    },
  };
}

function seed(name: string, value: string, path: string): Cookie {
  return { name, value, domain: 'api.boardsesh.com', path, expires: -1, secure: true, httpOnly: true, sameSite: 'Lax' };
}

describe('native silent fixed GET', () => {
  it('uses the supplied page identity and cookies once, applies headers before finishing the body', async () => {
    let held: ServerResponse | undefined;
    const peer = await createNativePeer((_request, response) => {
      held = response;
      response.writeHead(302, {
        location: 'com.example.qualification:/oauth/callback?error=consent_required',
        'set-cookie': 'updated=owned; Secure; HttpOnly; Path=/',
      });
      response.write('first-');
    });
    const browser = cookieContext([
      seed('specific', 'owned-specific', '/api/auth'),
      seed('root', 'owned-root', '/'),
      seed('wrong', 'unrelated', '/other'),
    ]);
    let settled = false;
    const captured = captureNativeSilentHttp({
      context: browser.context,
      targetURL,
      userAgent,
      proxyServer: peer.proxyServer,
      certificatePem: peer.certificatePem,
    }).finally(() => {
      settled = true;
    });
    try {
      await waitUntil(() => browser.updates.length === 1);
      expect(settled).toBe(false);
      expect(browser.updates[0]?.[0]).toMatchObject({
        name: 'updated',
        value: 'owned',
        domain: 'api.boardsesh.com',
        path: '/',
        secure: true,
        httpOnly: true,
      });
      expect(peer.requests).toHaveLength(1);
      expect(peer.requests[0]?.method).toBe('GET');
      expect(peer.requests[0]?.headers).toMatchObject({
        host: 'api.boardsesh.com',
        'user-agent': userAgent,
        accept: '*/*',
        'accept-encoding': 'gzip,deflate,br',
        cookie: 'specific=owned-specific; root=owned-root',
      });
      held?.end('last');
      const result = await captured;
      expect(result.requestURL).toBe(targetURL);
      expect(result.status).toBe(302);
      expect(result.bytes.toString()).toBe('first-last');
      expect(browser.reads).toBe(1);
      expect(browser.closes).toBe(0);
      expect(peer.connects).toBe(1);
      expect(peer.requests).toHaveLength(1);
    } finally {
      held?.end();
      await captured.catch(() => undefined);
      await peer.close();
    }
  }, 10000);

  it.each(['pending-connect', 'pending-tls'] as const)(
    'closes its real raw socket when cancelled during %s',
    async (mode) => {
      const peer = await createNativePeer((_request, response) => response.end(), mode);
      const browser = cookieContext();
      const controller = new AbortController();
      const original = new Error('Owned cancellation');
      const captured = captureNativeSilentHttp({
        context: browser.context,
        targetURL,
        userAgent,
        proxyServer: peer.proxyServer,
        certificatePem: peer.certificatePem,
        signal: controller.signal,
      });
      const received = captured.catch((error: unknown) => error);
      try {
        await waitUntil(() => peer.connects === 1);
        const abortedAt = performance.now();
        controller.abort(original);
        expect(await received).toBe(original);
        expect(performance.now() - abortedAt).toBeLessThanOrEqual(500);
        await waitUntil(
          () => peer.proxyPeers.length === 1 && peer.proxyPeers.every((socket) => socket.ended && socket.closed),
          Math.max(0, 650 - (performance.now() - abortedAt)),
        );
        expect(performance.now() - abortedAt).toBeLessThanOrEqual(650);
        expect(peer.requests).toHaveLength(0);
        expect(browser.closes).toBe(0);
      } finally {
        controller.abort(original);
        await received;
        await peer.close();
      }
    },
    10000,
  );

  it('does not retry a reset after one genuine HTTP GET', async () => {
    const peer = await createNativePeer((_request, response) => response.socket?.destroy());
    const browser = cookieContext();
    try {
      await expect(
        captureNativeSilentHttp({
          context: browser.context,
          targetURL,
          userAgent,
          proxyServer: peer.proxyServer,
          certificatePem: peer.certificatePem,
        }),
      ).rejects.toBeInstanceOf(Error);
      expect(peer.requests).toHaveLength(1);
      expect(peer.connects).toBe(1);
      expect(await browser.context.cookies()).toEqual([]);
      expect(browser.closes).toBe(0);
    } finally {
      await peer.close();
    }
  }, 10000);

  it('decodes a nonempty gzip response to the independently declared complete literal', async () => {
    const expected = Buffer.from('Owned complete gzip response: decoded bytes.');
    const compressed = gzipSync(expected);
    const peer = await createNativePeer((_request, response) => {
      response.writeHead(302, {
        location: 'com.example.qualification:/oauth/callback',
        'content-encoding': 'gzip',
      });
      response.end(compressed);
    });
    const browser = cookieContext();
    try {
      const captured = await captureNativeSilentHttp({
        context: browser.context,
        targetURL,
        userAgent,
        proxyServer: peer.proxyServer,
        certificatePem: peer.certificatePem,
      });
      expect(captured.bytes).toEqual(expected);
      expect(captured.status).toBe(302);
      expect(peer.requests).toHaveLength(1);
      expect(peer.connects).toBe(1);
      expect(browser.closes).toBe(0);
    } finally {
      await peer.close();
    }
  }, 10000);

  it('bypasses the gzip decoder for a genuinely empty body', async () => {
    const peer = await createNativePeer((_request, response) => {
      response.writeHead(302, { location: 'com.example.qualification:/oauth/callback', 'content-encoding': 'gzip' });
      response.end();
    });
    const browser = cookieContext();
    try {
      const captured = await captureNativeSilentHttp({
        context: browser.context,
        targetURL,
        userAgent,
        proxyServer: peer.proxyServer,
        certificatePem: peer.certificatePem,
      });
      expect(captured.bytes).toHaveLength(0);
      expect(captured.status).toBe(302);
      expect(peer.requests).toHaveLength(1);
    } finally {
      await peer.close();
    }
  }, 10000);

  it('cancels a held compressed response body with the original caller error', async () => {
    let prefixFlushed = false;
    const prefix = gzipSync(Buffer.from('owned decoded prefix\n'.repeat(4096)), {
      finishFlush: constants.Z_SYNC_FLUSH,
    });
    const peer = await createNativePeer((_request, response) => {
      response.writeHead(302, { 'content-encoding': 'gzip', 'set-cookie': 'decode-started=owned; Secure; Path=/' });
      response.write(prefix, () => {
        prefixFlushed = true;
      });
    });
    const browser = cookieContext();
    const controller = new AbortController();
    const original = new Error('Owned decoder cancellation');
    let settled = false;
    const received = captureNativeSilentHttp({
      context: browser.context,
      targetURL,
      userAgent,
      proxyServer: peer.proxyServer,
      certificatePem: peer.certificatePem,
      signal: controller.signal,
    })
      .catch((error: unknown) => error)
      .finally(() => {
        settled = true;
      });
    try {
      await waitUntil(() => prefixFlushed && browser.updates.length === 1);
      await new Promise<void>((complete) => setTimeout(complete, 25));
      expect(settled).toBe(false);
      const abortedAt = performance.now();
      controller.abort(original);
      expect(await received).toBe(original);
      expect(performance.now() - abortedAt).toBeLessThanOrEqual(500);
      expect(peer.requests).toHaveLength(1);
      expect(browser.updates).toHaveLength(1);
      expect(browser.closes).toBe(0);
    } finally {
      controller.abort(original);
      await received;
      await peer.close();
    }
  }, 10000);

  it('rejects duplicate Location fields after the original response', async () => {
    const peer = await createNativePeer((_request, response) => {
      response.writeHead(302, [
        'Location',
        'com.example.qualification:/first',
        'Location',
        'com.example.qualification:/second',
      ]);
      response.end('owned body');
    });
    try {
      await expect(
        captureNativeSilentHttp({
          context: cookieContext().context,
          targetURL,
          userAgent,
          proxyServer: peer.proxyServer,
          certificatePem: peer.certificatePem,
        }),
      ).rejects.toBeInstanceOf(Error);
      expect(peer.requests).toHaveLength(1);
    } finally {
      await peer.close();
    }
  }, 10000);

  it('keeps one absolute20s deadline across headers and an unfinished body', async () => {
    const browser = cookieContext();
    const peer = await createNativePeer((_request, response) => {
      response.writeHead(302, { 'set-cookie': 'deadline-header=owned; Secure; Path=/' });
      response.write('owned unfinished prefix');
    });
    const began = performance.now();
    const received = captureNativeSilentHttp({
      context: browser.context,
      targetURL,
      userAgent,
      proxyServer: peer.proxyServer,
      certificatePem: peer.certificatePem,
    }).catch((error: unknown) => error);
    try {
      await waitUntil(() => browser.updates.length === 1);
      const error = await received;
      const elapsedMs = performance.now() - began;
      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({ code: 'NATIVE_SILENT_DEADLINE' });
      expect(elapsedMs).toBeGreaterThanOrEqual(19500);
      expect(elapsedMs).toBeLessThanOrEqual(21500);
      expect(peer.requests).toHaveLength(1);
      expect(browser.closes).toBe(0);
    } finally {
      await received;
      await peer.close();
    }
  }, 30000);
});
