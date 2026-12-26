// @vitest-environment node
import type { NextConfig } from 'next';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { NodeNextRequest, NodeNextResponse } from 'next/dist/server/base-http/node';
import { sendResponse } from 'next/dist/server/send-response';
import { afterAll, describe, expect, it, vi } from 'vite-plus/test';

await vi.hoisted(async () => {
  // Next's standalone config tester needs the platform AsyncLocalStorage global.
  const { AsyncLocalStorage } = await import('node:async_hooks');
  vi.stubGlobal('AsyncLocalStorage', AsyncLocalStorage);
});
afterAll(() => vi.unstubAllGlobals());

const nextConfig = (await import('../../next.config.mjs')).default as unknown as NextConfig;

const ONE_DAY = 'public, max-age=86400';
/** What Next's own metadata routes answer in a production build. */
const METADATA_ROUTE_CACHE_CONTROL = 'public, max-age=0, must-revalidate';

async function configuredHeaders(pathname: string, requestHeaders: Record<string, string> = {}): Promise<Headers> {
  const response = await unstable_getResponseFromNextConfig({
    url: `https://www.boardsesh.com${pathname}`,
    headers: requestHeaders,
    nextConfig: { headers: nextConfig.headers },
  });
  return response.headers;
}

/** Sends a metadata route's response with the installed Next, after the configured headers. */
async function finalCacheControl(pathname: string): Promise<unknown> {
  const socket = new Socket();
  const request = new IncomingMessage(socket);
  request.method = 'HEAD';
  request.url = pathname;
  const response = new ServerResponse(request);
  for (const [name, content] of await configuredHeaders(pathname)) {
    response.setHeader(name, content);
  }
  try {
    await sendResponse(
      new NodeNextRequest(request),
      new NodeNextResponse(response),
      new Response(null, { headers: { 'Cache-Control': METADATA_ROUTE_CACHE_CONTROL } }),
    );
    return response.getHeader('cache-control');
  } finally {
    response.destroy();
    request.destroy();
    socket.destroy();
  }
}

describe('site icon and web app manifest caching', () => {
  it.each(['/favicon.ico', '/favicon.ico?favicon.0abc.ico', '/icon.png', '/manifest.webmanifest'])(
    'lets browsers and a CDN keep %s for a day, over the header of the route',
    async (pathname) => {
      expect((await configuredHeaders(pathname)).get('X-Content-Type-Options')).toBe('nosniff');
      expect(await finalCacheControl(pathname)).toBe(ONE_DAY);
    },
  );

  // Next answers `RSC: 1` with a 307 to `?_rsc`. A CDN that stores answers by URL
  // alone must not be told to keep that redirect in place of the file. The key is
  // in lower case, as Node passes it on.
  it.each(['/favicon.ico', '/icon.png', '/manifest.webmanifest'])(
    'gives a router request for %s no lifetime',
    async (pathname) => {
      const headers = await configuredHeaders(pathname, { rsc: '1' });
      expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(headers.has('Cache-Control')).toBe(false);
    },
  );

  it.each(['/', '/api/health', '/robots.txt', '/favicon.ico/other'])(
    'leaves %s to its own policy',
    async (pathname) => {
      expect((await configuredHeaders(pathname)).has('Cache-Control')).toBe(false);
      expect(await finalCacheControl(pathname)).toBe(METADATA_ROUTE_CACHE_CONTROL);
    },
  );
});
