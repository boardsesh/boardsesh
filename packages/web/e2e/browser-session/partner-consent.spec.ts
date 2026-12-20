import { expect, test } from './fixtures';
import { signInOnWww } from './helpers';
import { LEGACY_COOKIE, LOGIN_COOKIE, SESSION_COOKIE_NAME, WWW_ORIGIN } from './stack';
import { PARTNER_CONSENT_DETAILS_URL, PARTNER_CONSENT_PATH } from '../../app/lib/partner-oauth/authorization-query';

test.skip(
  process.env.AUTH_BROWSER_SESSION_MODE !== 'better-auth',
  'Requires the first-party Better Auth browser mode.',
);

test('partner consent names the first-party account and asks a signed-out browser to sign in', async ({
  context,
  page,
  freshAccount,
  restartStack,
}) => {
  // Only the web page and its session read are under test. The partner journey
  // separately exercises the issuer, signed request, approval, and code exchange.
  const clientId = 'bsk_page_fixture';
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const query = new URLSearchParams([
    ['client_id', clientId],
    ['exp', String(Math.floor(expiresAt.getTime() / 1000))],
    ['ba_param', 'client_id'],
    ['ba_param', 'exp'],
    ['ba_param', 'ba_param'],
    ['sig', 'synthetic-page-fixture'],
  ]);
  const consentUrl = `${WWW_ORIGIN}${PARTNER_CONSENT_PATH}?${query}`;
  const metadataRequests: unknown[] = [];
  await page.route(PARTNER_CONSENT_DETAILS_URL, async (route) => {
    const headers = {
      'Access-Control-Allow-Origin': WWW_ORIGIN,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    metadataRequests.push(route.request().postDataJSON());
    await route.fulfill({
      headers,
      json: {
        client: {
          clientId,
          name: 'Crimp Notes',
          homepageUrl: null,
          privacyPolicyUrl: null,
          termsUrl: null,
          redirectHost: 'crimp-notes.example',
        },
        scopes: [{ scope: 'profile:read', includesOnlyMeTicks: false }],
        reviewed: false,
        reconnect: false,
        expiresAt: expiresAt.toISOString(),
      },
    });
  });

  try {
    await restartStack({ webEnv: { PARTNER_OAUTH_MODE: 'allowlist' } });
    await page.goto(consentUrl);
    await expect(page.getByRole('heading', { name: 'Sign in again to continue' })).toBeVisible();
    expect(metadataRequests).toEqual([]);

    const account = freshAccount();
    await signInOnWww(page, account);
    // A real login also writes a legacy rollback cookie. Exercise the consent
    // page with only the first-party session available to its server-side read.
    await context.clearCookies({ name: LEGACY_COOKIE });
    const sessionCookieNames = (await context.cookies(WWW_ORIGIN))
      .map((cookie) => cookie.name)
      .filter((name) => SESSION_COOKIE_NAME.test(name));
    expect(sessionCookieNames).toEqual([LOGIN_COOKIE]);
    await page.goto(consentUrl);
    await expect(page.getByRole('heading', { name: 'Connect Crimp Notes to your Boardsesh account?' })).toBeVisible();
    await expect(page.getByText(`Signed in as ${account.email}.`)).toBeVisible();
    expect(metadataRequests).toContainEqual({ oauth_query: query.toString() });
  } finally {
    await restartStack();
  }
});
