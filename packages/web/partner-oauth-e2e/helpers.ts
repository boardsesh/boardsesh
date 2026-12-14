import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Browser, type BrowserContext, type Locator, type Page, type Request } from '@playwright/test';
import { CONSENT_COOKIE_NAME, CONSENT_VERSION, serializeConsentCookieValue } from '@boardsesh/consent';
import { GRAPHQL_URL, WWW_ORIGIN, type PartnerOAuthStack, type SeededAccount } from './stack';

function contextOptions(stack: PartnerOAuthStack) {
  return {
    ignoreHTTPSErrors: true,
    // Loopback stays direct: that is where the app's redirect lands.
    proxy: { server: stack.proxyServer, bypass: '127.0.0.1,localhost' },
  };
}

export async function newVisitor(
  browser: Browser,
  stack: PartnerOAuthStack,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(contextOptions(stack));
  // Analytics declined up front, as the main e2e suite does, so no banner sits over a form.
  await context.addCookies([
    {
      name: CONSENT_COOKIE_NAME,
      value: serializeConsentCookieValue({
        analytics: 'denied',
        version: CONSENT_VERSION,
        source: 'web',
        decidedAt: new Date().toISOString(),
      }),
      url: WWW_ORIGIN,
      sameSite: 'Lax',
    },
  ]);
  const page = await context.newPage();
  // A signed-in account with no analytics choice of its own is asked once, over
  // whatever page is open. Decline it the way a climber would.
  const consentPrompt = page.getByText('Help us improve Boardsesh?');
  await page.addLocatorHandler(consentPrompt, async () => {
    await page.getByRole('button', { name: 'No thanks', exact: true }).click();
    await expect(consentPrompt).toBeHidden();
  });
  return { context, page };
}

/** The first-party token www hands its own pages for GraphQL (`useWsAuthToken`). */
export async function firstPartyToken(page: Page): Promise<string> {
  const body = await page.evaluate(async () => {
    const response = await fetch('/api/internal/ws-auth', { cache: 'no-store' });
    return (await response.json()) as { token: string | null; authenticated: boolean };
  });
  expect(body.authenticated).toBe(true);
  if (!body.token) {
    throw new Error('www returned no token for a signed-in session.');
  }
  return body.token;
}

/** GraphQL from a www page to ws.boardsesh.com, the way the console and the logbook call it. */
export async function graphqlFromWww(page: Page, token: string, query: string, variables: Record<string, unknown>) {
  return page.evaluate(
    async ({ url, bearer, document, input }) => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ query: document, variables: input }),
      });
      return {
        status: response.status,
        body: (await response.json()) as {
          data?: Record<string, unknown> | null;
          errors?: Array<{ message: string; extensions?: Record<string, unknown> }>;
        },
      };
    },
    { url: GRAPHQL_URL, bearer: token, document: query, input: variables },
  );
}

/** Wait for the sign-in component's mount effect before submitting its SSR form. */
export async function visitWithSignInReady(page: Page, url: string): Promise<void> {
  let formMounted = false;
  const observeMount = (request: Request) => {
    // SocialLoginButtons is a child of both sign-in forms. Its effect runs
    // after hydration attaches their submit handlers; no fixed delay is needed.
    if (request.url() === `${WWW_ORIGIN}/api/auth/providers-config`) {
      formMounted = true;
    }
  };
  page.on('request', observeMount);
  try {
    await page.goto(url);
    if (['/auth/login', '/oauth/sign-in'].includes(new URL(page.url()).pathname)) {
      await expect.poll(() => formMounted, { message: 'The sign-in form has hydrated' }).toBe(true);
    }
  } finally {
    page.off('request', observeMount);
  }
}

export async function signInOnLoginPage(page: Page, account: SeededAccount): Promise<void> {
  // A cheap landing page: the consent page without a signed link only shows a card.
  await visitWithSignInReady(page, `${WWW_ORIGIN}/auth/login?callbackUrl=${encodeURIComponent('/oauth/consent')}`);
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${WWW_ORIGIN}/oauth/consent`);
}

/**
 * The climber's side of an app's authorization request: the www sign-in page,
 * then back through authorize onto the consent screen for `appName`. Resolves
 * with the consent screen showing; the caller checks what it lists and presses Allow.
 */
export async function signInToConsent(
  page: Page,
  authorizeUrl: string,
  account: SeededAccount,
  appName: string,
): Promise<void> {
  await visitWithSignInReady(page, authorizeUrl);
  await page.waitForURL((url) => url.origin === WWW_ORIGIN && url.pathname === '/oauth/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in to connect an app' })).toBeVisible();
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  // Back through authorize, now with a fresh www session, onto the consent screen.
  await page.waitForURL((url) => url.origin === WWW_ORIGIN && url.pathname === '/oauth/consent', {
    timeout: 60_000,
  });
  await expect(page.getByRole('heading', { name: `Connect ${appName} to your Boardsesh account?` })).toBeVisible();
}

/**
 * Connected apps on www `/settings`: open the app's detail, run `inspect` on it,
 * press Disconnect and confirm. Checks the `disconnectApp` mutation went out
 * with the climber's own session and the app left the list.
 */
export async function disconnectInConnectedApps(
  page: Page,
  appName: string,
  inspect: (detail: Locator) => Promise<void> = async () => undefined,
): Promise<void> {
  await page.goto(`${WWW_ORIGIN}/settings`);
  const connectedApps = page.getByRole('region', { name: 'Connected apps' });
  // The row the www settings page shows for this app; it opens the app's detail.
  await connectedApps.getByRole('button', { name: new RegExp(appName) }).click();
  const detail = page.getByRole('dialog', { name: appName });
  await expect(detail.getByRole('heading', { name: `What ${appName} can do`, exact: true })).toBeVisible();
  await inspect(detail);
  await detail.getByRole('button', { name: `Disconnect ${appName}` }).click();
  // Through the console's `disconnectApp` mutation, with the climber's own session.
  const disconnectRequest = page.waitForRequest(
    (request) => request.url() === GRAPHQL_URL && (request.postData() ?? '').includes('disconnectApp'),
  );
  const confirm = page.getByRole('dialog', { name: `Disconnect ${appName}?` });
  await confirm.getByRole('button', { name: 'Disconnect', exact: true }).click();
  const disconnectResponse = await (await disconnectRequest).response();
  expect(disconnectResponse?.status()).toBe(200);
  expect(await disconnectResponse?.json()).toEqual({ data: { disconnectApp: true } });
  await expect(page.getByText(`${appName} disconnected`)).toBeVisible();
  await expect(connectedApps.getByRole('button', { name: new RegExp(appName) })).toHaveCount(0);
}

/** The app's loopback redirect: a one-shot local server, as a CLI tool would run. */
export async function startLoopbackRedirect(): Promise<{
  server: Server;
  redirectUri: string;
  callback: Promise<URL>;
}> {
  let deliver: (url: URL) => void = () => undefined;
  const callback = new Promise<URL>((resolve) => {
    deliver = resolve;
  });
  const server = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? '/', `http://${incoming.headers.host}`);
    if (url.pathname !== '/callback') {
      outgoing.writeHead(404);
      outgoing.end();
      return;
    }
    outgoing.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    outgoing.end('<!doctype html><title>Crimp Notes</title><p>Connected. You can close this window.</p>');
    deliver(url);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { server, redirectUri: `http://127.0.0.1:${port}/callback`, callback };
}
