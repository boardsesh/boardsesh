// @vitest-environment-options {"url":"https://www.boardsesh.com/"}
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/**
 * What the browser SDK really sends, with the installed SDK and a stand-in for
 * the network. `instrumentation-client.test.ts` covers the options; this file
 * covers the envelopes: a page view without an error sends nothing, while
 * errors, logs and sampled traces still go out.
 */

type BrowserSdk = typeof import('@sentry/nextjs');

// Tests resolve `@sentry/nextjs` to its server entry. This is the one a browser gets.
vi.mock('@sentry/nextjs', async () => {
  const { createRequire } = await import('node:module');
  const { dirname, join } = await import('node:path');
  const nodeRequire = createRequire(import.meta.url);
  const packageRoot = dirname(nodeRequire.resolve('@sentry/nextjs/package.json'));
  return nodeRequire(join(packageRoot, 'build/cjs/index.client.js')) as BrowserSdk;
});

const SHARE_TOKEN = 'Ab3_dE-fGhIjKlMnOpQrSt';
const NOT_SAMPLED = 0.99;
const SAMPLED = 0;
const envelopes: string[] = [];

/** An envelope is lines of JSON: its own header, then a header and a payload per item. */
function sentItemTypes(): string[] {
  return envelopes.flatMap((envelope) =>
    envelope
      .split('\n')
      .filter((line, index) => line && index % 2 === 1)
      .map((itemHeader) => (JSON.parse(itemHeader) as { type: string }).type),
  );
}

let sdk: BrowserSdk;

/** Next replaces the current entry when a page hydrates and pushes one per navigation. */
async function visit(path: string): Promise<void> {
  window.history.replaceState(null, '', '/');
  window.history.pushState(null, '', path);
  await settle();
}

/** Lets the SDK's idle callbacks run, then empties its queues. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  await sdk.flush(1000);
}

describe('what the browser SDK sends', () => {
  beforeAll(async () => {
    vi.spyOn(Math, 'random').mockReturnValue(NOT_SAMPLED);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = init?.body;
        envelopes.push(typeof body === 'string' ? body : new TextDecoder().decode(body as BufferSource));
        return new Response('{}');
      }),
    );
    // The production build sets a release, and the SDK only sends sessions with one.
    vi.stubGlobal('_sentryRelease', 'test-release');
    sdk = await import('@sentry/nextjs');
    await import('../instrumentation-client');
  });

  afterAll(async () => {
    await sdk.close(1000);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    envelopes.length = 0;
  });

  it('sends nothing for a page view and a client-side navigation without an error', async () => {
    await visit('/about');
    expect(sentItemTypes()).toEqual([]);
  });

  it('sends an error, with the share token taken out', async () => {
    await visit(`/b/garage?invite=${SHARE_TOKEN}`);
    sdk.captureException(new Error('the climb list did not load'));
    await settle();
    expect(sentItemTypes()).toEqual(['event']);
    expect(envelopes[0]).toContain('the climb list did not load');
    expect(envelopes[0]).toContain('/b/garage');
    expect(envelopes[0]).not.toContain(SHARE_TOKEN);
  });

  it('sends logs', async () => {
    await visit('/about');
    sdk.logger.warn('a log line');
    await settle();
    expect(sentItemTypes()).toEqual(['log']);
  });

  it('sends a sampled trace', async () => {
    await visit('/about');
    vi.mocked(Math.random).mockReturnValue(SAMPLED);
    sdk.startNewTrace(() => sdk.startSpan({ name: 'page load', forceTransaction: true }, () => undefined));
    vi.mocked(Math.random).mockReturnValue(NOT_SAMPLED);
    await settle();
    expect(sentItemTypes()).toEqual(['transaction']);
  });

  it('leaves out one default integration and keeps the 10% trace rate', () => {
    const client = sdk.getClient();
    const defaultNames = sdk.getDefaultIntegrations({}).map((integration) => integration.name);
    // Next adds the tracing integration to the browser's defaults.
    const missing = [...defaultNames, 'BrowserTracing'].filter((name) => !client?.getIntegrationByName(name));
    expect(missing).toEqual(['BrowserSession']);
    expect(client?.getOptions().tracesSampleRate).toBe(0.1);
  });
});
