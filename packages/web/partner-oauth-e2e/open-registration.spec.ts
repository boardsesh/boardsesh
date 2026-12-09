import { expect, test, type Page } from '@playwright/test';
import * as oauth from 'oauth4webapi';
import { PARTNER_DEVELOPER_TERMS_VERSION } from '@boardsesh/auth-protocol/partner-oauth';
import { CREATE_OAUTH_CLIENT } from '@boardsesh/graphql/operations';
import { edgeFetch } from './edge';
import {
  disconnectInConnectedApps,
  firstPartyToken,
  graphqlFromWww,
  newVisitor,
  signInOnLoginPage,
  signInToConsent,
  startLoopbackRedirect,
} from './helpers';
import { plainTextOf, readMailFor } from './mail-sink';
import { API_HOST, GRAPHQL_URL, ISSUER, RESOURCE, WS_HOST, WWW_HOST, WWW_ORIGIN, readStack } from './stack';

/**
 * Public self-service registration, end to end, with `PARTNER_OAUTH_MODE=open`
 * on both servers and the `developer-console` flag forced off on both
 * (`playwright.partner-oauth-open.config.ts`). The developer is a fresh account
 * that nobody invited, with the legacy `emailVerified` stamp set:
 *
 * 1. The console and the developer terms render for them anyway.
 * 2. Until the independent developer email proof is complete, registration is
 *    refused with EMAIL_NOT_VERIFIED: before the email is requested, and after.
 * 3. The console sends the proof through the backend's own mail transport to a
 *    local SMTP sink; the spec reads the link from the message's text, as the
 *    developer reads it in their inbox.
 * 4. Another signed-in account cannot confirm that link. The developer can.
 * 5. The developer registers a public native app through the console form.
 * 6. A climber signs in, consents, the app exchanges its code with PKCE, reads
 *    `/v1/me`, and the climber disconnects it in Connected apps; the app's
 *    next call gets 401.
 */

const APP_NAME = 'Hangboard Diary';
const PUBLISHER_NAME = 'Open Door Climbing';
const HOMEPAGE_URL = 'https://hangboard-diary.example/';
const PRIVACY_POLICY_URL = 'https://hangboard-diary.example/privacy';
const SCOPES = 'profile:read offline_access';
/** Registered without a port: loopback redirects match on any port (RFC 8252 section 7.3). */
const REGISTERED_REDIRECT = 'http://127.0.0.1/callback';
/** The link in the proof email: www's own page, the secret only in the fragment. */
const PROOF_LINK = /https?:\/\/[^\s/]+\/developers\/apps\/verify-email#token=[A-Za-z0-9_-]+/;

test.describe.configure({ mode: 'serial' });

/** The console's own mutation, sent straight from the developer's page: what a script would try. */
async function expectRegistrationRefused(page: Page): Promise<void> {
  const attempt = await graphqlFromWww(page, await firstPartyToken(page), CREATE_OAUTH_CLIENT, {
    input: {
      name: APP_NAME,
      publisherName: PUBLISHER_NAME,
      homepageUrl: HOMEPAGE_URL,
      privacyPolicyUrl: PRIVACY_POLICY_URL,
      applicationType: 'NATIVE',
      tokenEndpointAuthMethod: 'NONE',
      redirectUris: [REGISTERED_REDIRECT],
      acceptedTermsVersion: PARTNER_DEVELOPER_TERMS_VERSION,
    },
  });
  expect(attempt.body.data?.createOAuthClient ?? null).toBeNull();
  expect(attempt.body.errors?.[0]?.extensions).toMatchObject({ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' });
}

test('open mode: an uninvited account proves its developer email, registers an app, and a climber connects and disconnects it', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const stack = readStack(browser.browserType().name(), 'open-registration');
  const { mailDirectory } = stack;
  if (!mailDirectory) {
    throw new Error('The open run started no mail sink.');
  }
  const appFetch = edgeFetch(stack.appEdgePort, stack.certificatePem, [API_HOST, WS_HOST, WWW_HOST]);
  const viaEdge = { [oauth.customFetch]: appFetch };

  // ---------------------------------------------------------------------
  // 1. Not invited, and the flag says no: the developer pages open anyway.
  // ---------------------------------------------------------------------
  const developer = await newVisitor(browser, stack);
  await signInOnLoginPage(developer.page, stack.developer);
  await developer.page.goto(`${WWW_ORIGIN}/developers/terms`);
  await expect(developer.page.getByRole('heading', { name: 'Boardsesh developer terms', level: 1 })).toBeVisible();
  await expect(developer.page.getByText(`Version ${PARTNER_DEVELOPER_TERMS_VERSION}`)).toBeVisible();

  await developer.page.goto(`${WWW_ORIGIN}/developers/apps`);
  await expect(developer.page.getByRole('heading', { name: 'Your apps', level: 1 })).toBeVisible();
  // The list answers EMAIL_NOT_VERIFIED, so the console asks for the proof instead of offering a form.
  await expect(developer.page.getByRole('heading', { name: 'Verify your developer email' })).toBeVisible();
  await expect(developer.page.getByText(`Send a confirmation link to ${stack.developer.email}.`)).toBeVisible();
  await expect(developer.page.getByRole('button', { name: 'Register your first app' })).toHaveCount(0);

  // ---------------------------------------------------------------------
  // 2. No proof, no app: the legacy emailVerified stamp does not count.
  // ---------------------------------------------------------------------
  await expectRegistrationRefused(developer.page);

  // ---------------------------------------------------------------------
  // 3. The console sends the proof email; the developer reads it.
  // ---------------------------------------------------------------------
  await developer.page.getByRole('button', { name: 'Send confirmation email' }).click();
  await expect(developer.page.getByText('Check your inbox. The link expires in 30 minutes.')).toBeVisible();
  // Requested is not proven.
  await expectRegistrationRefused(developer.page);

  await expect
    .poll(() => readMailFor(mailDirectory, stack.developer.email).length, {
      message: 'The proof email reached the mail sink',
      timeout: 20_000,
    })
    .toBe(1);
  const [proofMail] = readMailFor(mailDirectory, stack.developer.email);
  expect(proofMail.raw).toMatch(/^Subject: Verify your Boardsesh developer email$/m);
  const proofLink = PROOF_LINK.exec(plainTextOf(proofMail.raw))?.[0];
  if (!proofLink) {
    throw new Error('The proof email has no confirmation link.');
  }
  // www's public origin, as production sends it; the token is a 32-byte base64url secret.
  expect(proofLink).toMatch(
    new RegExp(`^${WWW_ORIGIN.replace(/\./g, '\\.')}/developers/apps/verify-email#token=[A-Za-z0-9_-]{43}$`),
  );

  // ---------------------------------------------------------------------
  // 4. The link belongs to the account that asked for it.
  // ---------------------------------------------------------------------
  // The message names three causes. The developer confirms this same token
  // right after, so it was neither expired nor replaced: the refusal is the
  // account binding.
  const bystander = await newVisitor(browser, stack);
  await signInOnLoginPage(bystander.page, stack.climber);
  await bystander.page.goto(proofLink);
  await bystander.page.getByRole('button', { name: 'Confirm developer email' }).click();
  await expect(
    bystander.page.getByText('This link expired, was replaced, or belongs to another account.', { exact: false }),
  ).toBeVisible();
  await bystander.context.close();

  await developer.page.goto(proofLink);
  // The page takes the token out of the address bar before anything else can read it.
  await expect.poll(() => new URL(developer.page.url()).hash).toBe('');
  await developer.page.getByRole('button', { name: 'Confirm developer email' }).click();
  await expect(developer.page.getByText('Your developer email is verified. You can register an app.')).toBeVisible();

  // ---------------------------------------------------------------------
  // 5. The developer registers a public native app in the console form.
  // ---------------------------------------------------------------------
  await developer.page.getByRole('link', { name: 'Open developer apps' }).click();
  await developer.page.waitForURL(`${WWW_ORIGIN}/developers/apps`);
  await developer.page.getByRole('button', { name: 'Register your first app' }).click();
  const form = developer.page.getByRole('dialog', { name: 'Register an app' });
  // By role: a radio's help text also says "redirect URIs".
  await form.getByRole('textbox', { name: 'App name' }).fill(APP_NAME);
  await form.getByRole('textbox', { name: 'Publisher' }).fill(PUBLISHER_NAME);
  await form.getByRole('textbox', { name: 'Homepage URL (optional)' }).fill(HOMEPAGE_URL);
  await form.getByRole('textbox', { name: 'Privacy policy URL' }).fill(PRIVACY_POLICY_URL);
  await form.getByRole('radio', { name: /^A mobile, desktop or command-line app/ }).check();
  await form.getByRole('radio', { name: /^On the device or in the browser/ }).check();
  await form.getByRole('textbox', { name: 'Redirect URIs' }).fill(REGISTERED_REDIRECT);
  await form.getByRole('checkbox', { name: 'I accept the Boardsesh developer terms for this app' }).check();
  const createResponse = developer.page.waitForResponse(
    (response) => response.url() === GRAPHQL_URL && (response.request().postData() ?? '').includes('createOAuthClient'),
  );
  await form.getByRole('button', { name: 'Register app' }).click();
  const createBody = (await (await createResponse).json()) as {
    data?: {
      createOAuthClient?: {
        clientSecret: string | null;
        client: { clientId: string; publisherName: string | null; redirectUris: string[] };
      };
    };
    errors?: unknown[];
  };
  expect(createBody.errors).toBeUndefined();
  const created = createBody.data?.createOAuthClient;
  if (!created) {
    throw new Error('createOAuthClient returned no app.');
  }
  // A public app gets no secret; PKCE protects its code.
  expect(created.clientSecret).toBeNull();
  expect(created.client.publisherName).toBe(PUBLISHER_NAME);
  expect(created.client.redirectUris).toEqual([REGISTERED_REDIRECT]);
  const registered = developer.page.getByRole('dialog', { name: `${APP_NAME} is registered` });
  await expect(registered.getByText('This is a public app, so there is no secret.', { exact: false })).toBeVisible();
  await registered.getByRole('button', { name: 'Done' }).click();
  await expect(developer.page.getByRole('heading', { name: APP_NAME, level: 2 })).toBeVisible();
  await developer.context.close();

  // ---------------------------------------------------------------------
  // 6. A climber connects the app, the app reads /v1/me, the climber disconnects it.
  // ---------------------------------------------------------------------
  const client: oauth.Client = { client_id: created.client.clientId };
  const clientAuth = oauth.None();
  const issuer = new URL(ISSUER);
  const authorizationServer = await oauth.processDiscoveryResponse(
    issuer,
    await oauth.discoveryRequest(issuer, { algorithm: 'oauth2', ...viaEdge }),
  );
  const loopback = await startLoopbackRedirect();
  try {
    const verifier = oauth.generateRandomCodeVerifier();
    const state = oauth.generateRandomState();
    const authorizeUrl = new URL(authorizationServer.authorization_endpoint ?? '');
    authorizeUrl.search = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: loopback.redirectUri,
      scope: SCOPES,
      state,
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      resource: RESOURCE,
    }).toString();

    const climber = await newVisitor(browser, stack);
    await signInToConsent(climber.page, authorizeUrl.toString(), stack.climber, APP_NAME);
    await expect(climber.page.getByText(`Made by ${PUBLISHER_NAME}`)).toBeVisible();
    await expect(climber.page.getByText('See your display name and profile photo')).toBeVisible();
    await expect(
      climber.page.getByText("Boardsesh hasn't reviewed this app. Only connect apps you trust."),
    ).toBeVisible();
    await climber.page.getByRole('button', { name: 'Allow', exact: true }).click();

    const callbackUrl = await loopback.callback;
    const exchanged = await oauth.processAuthorizationCodeResponse(
      authorizationServer,
      client,
      await oauth.authorizationCodeGrantRequest(
        authorizationServer,
        client,
        clientAuth,
        oauth.validateAuthResponse(authorizationServer, client, callbackUrl, state),
        loopback.redirectUri,
        verifier,
        { additionalParameters: { resource: RESOURCE }, ...viaEdge },
      ),
    );
    const callMe = () =>
      appFetch(new URL(`${RESOURCE}/me`), {
        headers: { Authorization: `Bearer ${exchanged.access_token}`, Accept: 'application/json' },
      });

    const me = await callMe();
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as { id: string; displayName: string | null };
    expect(meBody.id).toMatch(/^usr_[A-Za-z0-9]+$/);
    expect(meBody.id).not.toContain(stack.climber.userId);
    expect(meBody.displayName).toBe(stack.climber.name);

    await disconnectInConnectedApps(climber.page, APP_NAME);
    const afterDisconnect = await callMe();
    expect(afterDisconnect.status).toBe(401);
    expect(afterDisconnect.headers.get('www-authenticate') ?? '').toContain('error="invalid_token"');
    await climber.context.close();
  } finally {
    loopback.server.closeAllConnections();
    await new Promise<void>((done) => loopback.server.close(() => done()));
  }
});
