import { createHash, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { communityRoles } from '@boardsesh/db/schema';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import {
  oauthAccessToken,
  oauthAppPolicy,
  oauthClient,
  oauthClientResource,
  oauthConnections,
  oauthConsent,
  oauthConsentInteractions,
  oauthGrants,
  oauthRefreshToken,
  oauthVerification,
  partnerAppRegistrations,
  partnerDeveloperBans,
  partnerDeveloperEmails,
  userCredentials,
  users,
} from '@boardsesh/db/schema/auth';
import type { WebSignInProof } from '@boardsesh/shared-schema';
import { getWorkerDatabaseUrl } from '../../../__tests__/worker-db';
import { db } from '../../../db/client';
import { getPostgresErrorCode } from '../../../utils/postgres-errors';
import { listConnectedApps } from '../connected-apps';
import { disconnectPartnerConnection } from '../connection';
import { createPartnerAuthorityRuntime, type PartnerAuthorityRuntime } from '../authority';
import { PARTNER_SCOPES } from '../configuration';
import { logger } from '../../../utils/logger';
import { banPartnerDeveloper, type PartnerModerationDatabase } from '../moderation';
import { managedClientProblem, type PartnerAppChangeNotice, type PartnerAppChangeNotifier } from '../registration';
import { createPartnerOriginDirectory } from '../registered-origins';
import {
  PARTNER_APP_REGISTRATION_WINDOW_DAYS,
  PARTNER_APP_REGISTRATIONS_PER_WINDOW,
  PARTNER_APPS_PER_DEVELOPER,
  PARTNER_LAUNCH_MAX_ACTIVE_CONNECTIONS,
  PARTNER_LAUNCH_MAX_NEW_CONNECTIONS_PER_DAY,
  PARTNER_REDIRECT_URIS_PER_APP,
  PartnerRegistrationError,
  type PartnerAppCredentials,
} from '../registration-rules';
import type { PartnerDatabase } from '../tables';
import {
  createAuthorityDatabase,
  createPartnerTestEnvironment,
  TEST_CONFIGURATION,
  TEST_DEVELOPER_TERMS_VERSION,
  TEST_OAUTH_OPTIONS,
  TEST_RESOURCE,
  type PartnerTestEnvironment,
  type TestClimber,
  type TestClient,
} from './partner-fixture';

/** The GraphQL pool, which the console's operations run on. */
const consoleDatabase = db as unknown as PartnerDatabase;

const APP_INPUT = {
  name: 'Hangboard Planner',
  publisherName: 'Planner Labs',
  homepageUrl: 'https://planner.example.test/',
  privacyPolicyUrl: 'https://planner.example.test/privacy',
  applicationType: 'web',
  tokenEndpointAuthMethod: 'client_secret_post',
  redirectUris: ['https://planner.example.test/oauth/boardsesh'],
  acceptedTermsVersion: TEST_DEVELOPER_TERMS_VERSION,
};

const NATIVE_PUBLIC_INPUT = {
  name: 'Fingerboard CLI',
  publisherName: 'Ana Ruiz',
  homepageUrl: null,
  privacyPolicyUrl: 'https://cli.example.test/privacy',
  applicationType: 'native',
  tokenEndpointAuthMethod: 'none',
  redirectUris: ['http://127.0.0.1/callback', 'com.example.cli:/oauth/boardsesh'],
  acceptedTermsVersion: TEST_DEVELOPER_TERMS_VERSION,
};

/** The fields of each logged warning whose message contains `text`, in order. */
function loggedFields(calls: ReadonlyArray<readonly unknown[]>, text: string): unknown[] {
  return calls.filter(([message]) => String(message).includes(text)).map(([, fields]) => fields);
}

/** A sign-in made just now while links were guarded: a developer who has just signed in again. */
function freshSignIn(): WebSignInProof {
  return { authenticatedAtMs: Date.now(), linkGuarded: true };
}

async function refusal(promise: Promise<unknown>): Promise<PartnerRegistrationError> {
  const error = await promise.then(
    () => undefined,
    (rejected: unknown) => rejected,
  );
  if (!(error instanceof PartnerRegistrationError)) {
    throw new Error(`Expected a registration refusal, got ${String(error)}`);
  }
  return error;
}

describe('partner app registration', () => {
  let environment: PartnerTestEnvironment;
  let runtime: PartnerAuthorityRuntime;
  let closeRuntimeDatabase: () => Promise<void>;
  /** Every change notice the registration sent, in order, instead of an email. */
  const notices: PartnerAppChangeNotice[] = [];

  beforeAll(async () => {
    environment = await createPartnerTestEnvironment();
    const runtimeDatabase = createAuthorityDatabase('partner-registration-test');
    closeRuntimeDatabase = () => runtimeDatabase.close();
    runtime = await createPartnerAuthorityRuntime(runtimeDatabase.database, TEST_CONFIGURATION, {
      logbook: { feed: db, snapshots: db },
      close: () => runtimeDatabase.close(),
      notifyDeveloper: async (notice) => {
        notices.push(notice);
      },
    });
  });

  function noticesFor(clientId: string): PartnerAppChangeNotice[] {
    return notices.filter((notice) => notice.clientId === clientId);
  }

  afterAll(async () => {
    await environment?.close();
    await closeRuntimeDatabase?.();
  });

  async function createDeveloper({ verified = true }: { verified?: boolean } = {}): Promise<string> {
    const developerId = `developer-${randomUUID()}`;
    await db.insert(users).values({
      id: developerId,
      email: `${developerId}@example.invalid`,
      emailVerified: verified ? new Date() : null,
    });
    return developerId;
  }

  function register(developerId: string, input: Record<string, unknown> = APP_INPUT): Promise<PartnerAppCredentials> {
    return runtime.registration.createApp(consoleDatabase, developerId, input);
  }

  function testClient(credentials: PartnerAppCredentials, climber: TestClimber): TestClient {
    return {
      clientId: credentials.app.clientId,
      clientSecret: credentials.clientSecret ?? undefined,
      redirectUri: credentials.app.redirectUris[0],
      owner: climber,
    };
  }

  /** Authorize, approve consent, exchange: what a climber connecting a registered app goes through. */
  async function connect(client: TestClient) {
    const atConsent = await environment.authorize(client);
    expect(atConsent.location).toContain(TEST_OAUTH_OPTIONS.consentPage);
    const accepted = await environment.consent(client.owner, {
      accept: true,
      oauth_query: new URL(atConsent.location!).searchParams.toString(),
    });
    expect(accepted.response.status).toBe(200);
    return environment.exchange(client, { location: accepted.body.url!, verifier: atConsent.verifier });
  }

  /** The token endpoint authenticates the client before it looks at the token. */
  async function clientAuthenticates(client: TestClient): Promise<boolean> {
    const { body } = await environment.refresh(client, `unknown-${randomUUID()}`, environment.instance);
    if (body.error === 'invalid_grant') {
      return true;
    }
    if (body.error === 'invalid_client') {
      return false;
    }
    throw new Error(`Unexpected token response ${JSON.stringify(body)}`);
  }

  describe('Boardsesh branding for global admins', () => {
    const brandedInput = {
      ...NATIVE_PUBLIC_INPUT,
      name: 'Boardsesh MCP',
      publisherName: 'Boardsesh',
      homepageUrl: 'https://www.boardsesh.com/',
      privacyPolicyUrl: 'https://www.boardsesh.com/privacy',
      redirectUris: ['http://127.0.0.1/oauth/boardsesh', 'com.boardsesh.mcp:/oauth/callback'],
    };

    async function createAdmin(verified = true): Promise<string> {
      const developerId = await createDeveloper({ verified });
      await db.insert(communityRoles).values({ userId: developerId, role: 'admin' });
      return developerId;
    }

    it('creates and edits branded apps using the normal managed OAuth policy', async () => {
      const developerId = await createAdmin();
      const created = await register(developerId, brandedInput);
      expect(created.clientSecret).toBeNull();
      expect(created.app).toMatchObject({
        name: 'Boardsesh MCP',
        publisherName: 'Boardsesh',
        homepageUrl: brandedInput.homepageUrl,
        privacyPolicyUrl: brandedInput.privacyPolicyUrl,
        redirectUris: brandedInput.redirectUris,
      });
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, created.app.clientId));
      expect(row).toMatchObject({
        userId: developerId,
        skipConsent: false,
        requirePKCE: true,
        scopes: [...PARTNER_SCOPES],
      });
      expect(managedClientProblem(row, developerId)).toBeNull();
      const updated = await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        created.app.clientId,
        {
          name: 'Boardsesh Training',
          publisherName: 'Boardsesh Team',
          homepageUrl: 'https://boardsesh.com/developers',
          privacyPolicyUrl: 'https://boardsesh.com/privacy',
          redirectUris: ['https://www.boardsesh.com/oauth/callback', 'com.boardsesh.app:/oauth/boardsesh'],
        },
        freshSignIn(),
      );
      expect(updated).toMatchObject({
        name: 'Boardsesh Training',
        publisherName: 'Boardsesh Team',
        redirectUris: ['https://www.boardsesh.com/oauth/callback', 'com.boardsesh.app:/oauth/boardsesh'],
      });
      await db.delete(communityRoles).where(eq(communityRoles.userId, developerId));
      expect(
        (
          await refusal(
            runtime.registration.updateApp(
              consoleDatabase,
              developerId,
              created.app.clientId,
              {
                name: 'Boardsesh Again',
                allowBoardseshBranding: true,
                isAdmin: true,
              },
              undefined,
            ),
          )
        ).reason,
      ).toBe('name_reserved');
    });

    it('ignores forged privilege fields and board-scoped admin or community-leader roles', async () => {
      for (const role of [null, 'admin', 'community_leader'] as const) {
        const developerId = await createDeveloper();
        if (role) {
          await db
            .insert(communityRoles)
            .values({ userId: developerId, role, boardType: role === 'admin' ? 'kilter' : null });
        }
        const privilege = {
          isAdmin: true,
          allowBoardseshBranding: true,
          role: 'admin',
          policy: { allowBoardseshBranding: true },
        };
        for (const patch of [
          { name: 'Boardsesh MCP' },
          { publisherName: 'Boardsesh' },
          { homepageUrl: 'https://boardsesh.com/' },
          { privacyPolicyUrl: 'https://boardsesh.com/privacy' },
          { redirectUris: ['https://www.boardsesh.com/oauth/callback'] },
          { redirectUris: ['com.boardsesh.app:/oauth/boardsesh'] },
          { redirectUris: ['boardsesh://oauth/callback'] },
        ]) {
          // A name too close to Boardsesh is `name_reserved`; a Boardsesh URL or scheme, `invalid_input`.
          const named = 'name' in patch || 'publisherName' in patch;
          expect(
            (await refusal(register(developerId, { ...NATIVE_PUBLIC_INPUT, ...privilege, ...patch }))).reason,
          ).toBe(named ? 'name_reserved' : 'invalid_input');
        }
        const created = await register(developerId, NATIVE_PUBLIC_INPUT);
        expect(
          (
            await refusal(
              runtime.registration.updateApp(
                consoleDatabase,
                developerId,
                created.app.clientId,
                {
                  publisherName: 'Boardsesh',
                  ...privilege,
                },
                undefined,
              ),
            )
          ).reason,
        ).toBe('name_reserved');
      }
    });

    it('retains other maker restrictions, verified email, terms, ownership and recent sign-in', async () => {
      const developerId = await createAdmin();
      for (const patch of [
        { name: 'Boardsesh Kilter' },
        { publisherName: 'Aurora' },
        { acceptedTermsVersion: 'old' },
        { redirectUris: ['https://boardsesh.com/oauth#fragment'] },
        { redirectUris: ['http://boardsesh.com/oauth'] },
        { redirectUris: ['boardsesh://oauth/callback'] },
        { homepageUrl: 'https://user:password@boardsesh.com/' },
      ]) {
        const named = 'name' in patch || 'publisherName' in patch;
        expect((await refusal(register(developerId, { ...brandedInput, ...patch }))).reason).toBe(
          named ? 'name_reserved' : 'invalid_input',
        );
      }
      expect((await refusal(register(await createAdmin(false), brandedInput))).reason).toBe('email_not_verified');
      const created = await register(developerId, brandedInput);
      expect(
        (
          await refusal(
            runtime.registration.updateApp(
              consoleDatabase,
              developerId,
              created.app.clientId,
              {
                redirectUris: ['https://boardsesh.com/oauth/callback'],
              },
              undefined,
            ),
          )
        ).reason,
      ).toBe('recent_sign_in_required');
      const otherOwner = await register(await createDeveloper(), NATIVE_PUBLIC_INPUT);
      expect(
        (
          await refusal(
            runtime.registration.updateApp(
              consoleDatabase,
              developerId,
              otherOwner.app.clientId,
              {
                name: 'Boardsesh MCP',
              },
              undefined,
            ),
          )
        ).reason,
      ).toBe('not_found');
    });
  });

  describe('the managed registration body', () => {
    it('fixes consent, PKCE, the auth method, scopes and the resource, and writes the launch caps', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, created.app.clientId));
      expect(row).toMatchObject({
        userId: developerId,
        skipConsent: false,
        requirePKCE: true,
        tokenEndpointAuthMethod: 'client_secret_post',
        jwks: null,
        jwksUri: null,
        disabled: false,
        applicationType: 'web',
        grantTypes: ['authorization_code', 'refresh_token'],
        responseTypes: ['code'],
        scopes: PARTNER_SCOPES,
        clientCredentialsScopes: [],
        redirectUris: APP_INPUT.redirectUris,
        name: APP_INPUT.name,
        uri: APP_INPUT.homepageUrl,
        policy: APP_INPUT.privacyPolicyUrl,
      });
      expect(row.enableEndSession).not.toBe(true);
      expect(managedClientProblem(row, developerId)).toBeNull();

      const links = await db
        .select({ resourceId: oauthClientResource.resourceId })
        .from(oauthClientResource)
        .where(eq(oauthClientResource.clientId, created.app.clientId));
      expect(links).toEqual([{ resourceId: TEST_RESOURCE }]);

      const [policy] = await db.select().from(oauthAppPolicy).where(eq(oauthAppPolicy.clientId, created.app.clientId));
      expect(policy).toMatchObject({
        ownerUserId: developerId,
        publisherName: APP_INPUT.publisherName,
        maxActiveConnections: 25,
        maxNewConnectionsPerDay: 20,
        suspendedAt: null,
        termsVersion: TEST_DEVELOPER_TERMS_VERSION,
      });
      // Accepted during this registration, by the database row's own account.
      expect(policy.termsAcceptedAt).toBeInstanceOf(Date);
      expect(Math.abs(Date.now() - (policy.termsAcceptedAt as Date).getTime())).toBeLessThan(60_000);
      expect([PARTNER_LAUNCH_MAX_ACTIVE_CONNECTIONS, PARTNER_LAUNCH_MAX_NEW_CONNECTIONS_PER_DAY]).toEqual([25, 20]);
      expect(created.app).toMatchObject({
        publisherName: APP_INPUT.publisherName,
        maxActiveConnections: 25,
        maxNewConnectionsPerDay: 20,
      });
    });

    it('requires a publisher that does not pass as Boardsesh or a board maker, and writes nothing without one', async () => {
      const developerId = await createDeveloper();
      expect((await refusal(register(developerId, { ...APP_INPUT, publisherName: undefined }))).message).toMatch(
        /who makes the app/,
      );
      for (const publisherName of ['Boardsesh Team', 'Aurora Climbing', 'Moon Climbing', 'K1lter Grips']) {
        const refused = await refusal(register(developerId, { ...APP_INPUT, publisherName }));
        expect(refused).toMatchObject({ reason: 'name_reserved', field: 'publisherName' });
        expect(refused.message).toMatch(/publisher name is too close to a name Boardsesh protects/);
      }
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(0);
    });

    it('requires the current developer terms, and writes nothing without them', async () => {
      const developerId = await createDeveloper();
      for (const acceptedTermsVersion of [undefined, '2026-01-01']) {
        const refused = await refusal(register(developerId, { ...APP_INPUT, acceptedTermsVersion }));
        expect(refused.reason).toBe('invalid_input');
        expect(refused.message).toMatch(/Accept the current Boardsesh developer terms/);
      }
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(0);
    });

    it("registers nothing while the deployment's developer terms are a draft", async () => {
      const draftDatabase = createAuthorityDatabase('partner-registration-draft-terms');
      try {
        const draftRuntime = await createPartnerAuthorityRuntime(
          draftDatabase.database,
          { ...TEST_CONFIGURATION, developerTermsVersion: '2026-11-10-draft' },
          { logbook: { feed: db, snapshots: db }, close: () => draftDatabase.close() },
        );
        const developerId = await createDeveloper();
        const refused = await refusal(
          draftRuntime.registration.createApp(consoleDatabase, developerId, {
            ...APP_INPUT,
            acceptedTermsVersion: '2026-11-10-draft',
          }),
        );
        expect(refused.reason).toBe('terms_unpublished');
        expect(refused.message).toMatch(/^Developer terms are not published yet/);
        expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(0);
      } finally {
        await draftDatabase.close();
      }
    });

    it('ignores every hazard a caller slips into the input, and refuses private_key_jwt', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId, {
        ...APP_INPUT,
        skipConsent: true,
        skip_consent: true,
        requirePKCE: false,
        require_pkce: false,
        jwksUri: 'https://keys.example.test/jwks.json',
        jwks_uri: 'https://keys.example.test/jwks.json',
        scope: 'admin:everything',
      });
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, created.app.clientId));
      expect(row).toMatchObject({ skipConsent: false, requirePKCE: true, jwksUri: null, scopes: PARTNER_SCOPES });

      for (const tokenEndpointAuthMethod of ['private_key_jwt', 'client_secret_jwt', 'tls_client_auth']) {
        const refused = await refusal(register(developerId, { ...APP_INPUT, tokenEndpointAuthMethod }));
        expect(refused.reason).toBe('invalid_input');
      }
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(1);
    });

    it('refuses, and rolls back, a stored client outside the managed policy', () => {
      const base = {
        id: 'row',
        clientId: 'client',
        clientSecret: '$ba$encrypted',
        clientDiscoveryId: null,
        disabled: false,
        skipConsent: false,
        enableEndSession: null,
        subjectType: null,
        scopes: PARTNER_SCOPES,
        clientCredentialsScopes: [],
        userId: 'developer',
        createdAt: new Date(),
        updatedAt: new Date(),
        name: 'App',
        uri: null,
        icon: null,
        contacts: null,
        tos: null,
        policy: 'https://example.test/privacy',
        softwareId: null,
        softwareVersion: null,
        softwareStatement: null,
        redirectUris: ['https://example.test/cb'],
        postLogoutRedirectUris: null,
        backchannelLogoutUri: null,
        backchannelLogoutSessionRequired: null,
        tokenEndpointAuthMethod: 'client_secret_basic',
        applicationType: 'web',
        jwks: null,
        jwksUri: null,
        grantTypes: ['authorization_code', 'refresh_token'],
        responseTypes: ['code'],
        requirePKCE: true,
        dpopBoundAccessTokens: false,
        referenceId: null,
        metadata: null,
      } satisfies typeof oauthClient.$inferSelect;
      expect(managedClientProblem(base, 'developer')).toBeNull();
      expect(managedClientProblem({ ...base, skipConsent: true }, 'developer')).toBe('skip_consent');
      expect(managedClientProblem({ ...base, skipConsent: null }, 'developer')).toBe('skip_consent');
      expect(managedClientProblem({ ...base, requirePKCE: false }, 'developer')).toBe('require_pkce');
      expect(managedClientProblem({ ...base, requirePKCE: null }, 'developer')).toBe('require_pkce');
      expect(managedClientProblem({ ...base, tokenEndpointAuthMethod: 'private_key_jwt' }, 'developer')).toBe(
        'token_endpoint_auth_method',
      );
      expect(managedClientProblem({ ...base, jwksUri: 'https://keys.example.test' }, 'developer')).toBe('jwks');
      expect(managedClientProblem({ ...base, userId: 'someone-else' }, 'developer')).toBe('owner');
      expect(managedClientProblem({ ...base, grantTypes: ['client_credentials'] }, 'developer')).toBe('grant_types');
      expect(managedClientProblem({ ...base, clientCredentialsScopes: ['profile:read'] }, 'developer')).toBe(
        'client_credentials_scopes',
      );
      expect(managedClientProblem({ ...base, tokenEndpointAuthMethod: 'none' }, 'developer')).toBe('client_secret');
      expect(managedClientProblem({ ...base, clientSecret: null }, 'developer')).toBe('client_secret');
      // No list means every scope the provider serves; the gym assistants' are never an app's.
      expect(managedClientProblem({ ...base, scopes: null }, 'developer')).toBe('scopes');
      expect(managedClientProblem({ ...base, scopes: [] }, 'developer')).toBe('scopes');
      expect(managedClientProblem({ ...base, scopes: [...PARTNER_SCOPES, 'gyms:read'] }, 'developer')).toBe('scopes');
      expect(managedClientProblem({ ...base, scopes: ['profile:read', 'offline_access'] }, 'developer')).toBeNull();
    });
  });

  describe('client secrets', () => {
    it('are made by the server, shown once, stored encrypted with the authority secret, and authenticate', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const secret = created.clientSecret;
      expect(secret).toMatch(/^[A-Za-z]{32}$/);

      const [row] = await db
        .select({ clientSecret: oauthClient.clientSecret })
        .from(oauthClient)
        .where(eq(oauthClient.clientId, created.app.clientId));
      // Better Auth's versioned envelope from PARTNER_OAUTH_SECRETS, not the secret and not a bare hash.
      expect(row.clientSecret).toMatch(/^\$ba\$1\$/);
      expect(row.clientSecret).not.toContain(secret);
      expect(row.clientSecret).not.toBe(createHash('sha256').update(secret!).digest('base64url'));

      // Never readable again: the record and the list carry no secret at all.
      expect(Object.keys(created.app)).not.toContain('clientSecret');
      const listed = await runtime.registration.listApps(consoleDatabase, developerId);
      expect(listed).toEqual([created.app]);
      expect(JSON.stringify(listed)).not.toContain(secret);

      // A second authority with the same PARTNER_OAUTH_SECRETS verifies it.
      const climber = await environment.createClimber();
      expect(await clientAuthenticates(testClient(created, climber))).toBe(true);
      expect(await clientAuthenticates({ ...testClient(created, climber), clientSecret: `${secret}x` })).toBe(false);
    });

    it('rotates immediately: the old secret stops working and the new one works', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const created = await register(developerId);
      const issued = await connect(testClient(created, climber));
      expect(issued.response.status).toBe(200);

      const rotated = await runtime.registration.rotateSecret(
        consoleDatabase,
        developerId,
        created.app.clientId,
        freshSignIn(),
      );
      expect(rotated.clientSecret).toMatch(/^[A-Za-z]{32}$/);
      expect(rotated.clientSecret).not.toBe(created.clientSecret);
      // The same app, now with the climber who connected since it was registered.
      expect(rotated.app).toEqual({ ...created.app, activeConnections: 1 });

      const oldClient = testClient(created, climber);
      const newClient = testClient(rotated, climber);
      expect(await clientAuthenticates(oldClient)).toBe(false);
      expect((await environment.refresh(oldClient, issued.body.refresh_token!)).body.error).toBe('invalid_client');
      expect(await clientAuthenticates(newClient)).toBe(true);
      expect((await environment.refresh(newClient, issued.body.refresh_token!)).response.status).toBe(200);
    });

    it('a public app gets none, and has nothing to rotate', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId, NATIVE_PUBLIC_INPUT);
      expect(created.clientSecret).toBeNull();
      expect(created.app).toMatchObject({
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
        homepageUrl: null,
      });
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, created.app.clientId));
      expect(row.clientSecret).toBeNull();
      expect(
        (
          await refusal(
            runtime.registration.rotateSecret(consoleDatabase, developerId, created.app.clientId, freshSignIn()),
          )
        ).reason,
      ).toBe('no_secret');
    });
  });

  describe('a registered app in the OAuth flow', () => {
    it('always shows consent, then issues and refreshes tokens', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const client = testClient(await register(developerId), climber);
      const issued = await connect(client);
      expect(issued.response.status).toBe(200);
      expect(issued.body.scope).toBe('profile:read offline_access');
      expect((await environment.refresh(client, issued.body.refresh_token!)).response.status).toBe(200);
    });

    it('requires PKCE even from a confidential app', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const client = testClient(await register(developerId), climber);
      const withoutChallenge = await environment.authorize(client, { omitChallenge: true });
      expect(withoutChallenge.location).not.toContain('code=');
      expect(withoutChallenge.location).not.toContain(TEST_OAUTH_OPTIONS.consentPage);
    });

    it('lets a native public app redirect to any loopback port it registered without one', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const created = await register(developerId, NATIVE_PUBLIC_INPUT);
      const client = { ...testClient(created, climber), redirectUri: 'http://127.0.0.1:53117/callback' };
      const atConsent = await environment.authorize(client);
      expect(atConsent.location).toContain(TEST_OAUTH_OPTIONS.consentPage);
      const elsewhere = await environment.authorize({ ...client, redirectUri: 'http://127.0.0.1:53117/other' });
      expect(elsewhere.location).not.toContain(TEST_OAUTH_OPTIONS.consentPage);
    });

    it('makes a new web origin eligible for CORS at once', async () => {
      const developerId = await createDeveloper();
      const origin = `https://${randomUUID()}.example.test`;
      expect(await runtime.registeredOrigins.isRegisteredOrigin(origin)).toBe(false);
      await register(developerId, { ...APP_INPUT, redirectUris: [`${origin}/callback`] });
      expect(await runtime.registeredOrigins.isRegisteredOrigin(origin)).toBe(true);
    });

    it('gives CORS to the origins of live developer apps only, never an assistant metadata identity', async () => {
      const developerId = await createDeveloper();
      const origin = `https://${randomUUID()}.example.test:8443`;
      const created = await register(developerId, {
        ...APP_INPUT,
        redirectUris: [`${origin}/callback?tab=connect`, `${origin}/other`],
      });
      const otherDeveloperOrigin = `https://${randomUUID()}.example.test`;
      await register(await createDeveloper(), { ...APP_INPUT, redirectUris: [`${otherDeveloperOrigin}/callback`] });
      // Anyone can publish a client metadata document; it never earns CORS.
      const assistantOrigin = `https://${randomUUID()}.example.test`;
      await db.insert(oauthClient).values({
        id: randomUUID(),
        clientId: `${assistantOrigin}/oauth/client.json`,
        clientDiscoveryId: 'cimd',
        redirectUris: [`${assistantOrigin}/callback`],
      });
      runtime.registeredOrigins.invalidate();
      expect(await runtime.registeredOrigins.clientOwnsOrigin(created.app.clientId, origin)).toBe(true);
      expect(await runtime.registeredOrigins.clientOwnsOrigin(created.app.clientId, otherDeveloperOrigin)).toBe(false);
      expect(await runtime.registeredOrigins.isRegisteredOrigin(assistantOrigin)).toBe(false);

      // Suspended on the policy row alone is suspended.
      await db
        .update(oauthAppPolicy)
        .set({ suspendedAt: new Date(), suspensionReason: 'Policy row only' })
        .where(eq(oauthAppPolicy.clientId, created.app.clientId));
      runtime.registeredOrigins.invalidate();
      expect(await runtime.registeredOrigins.isRegisteredOrigin(origin)).toBe(false);
      expect(await runtime.registeredOrigins.isRegisteredOrigin(otherDeveloperOrigin)).toBe(true);
    });

    it('keeps the apps climbers use in a full origin snapshot, and looks the rest up one at a time', async () => {
      const connectedOrigin = `https://${randomUUID()}.example.test`;
      const connectedApp = await register(await createDeveloper(), {
        ...APP_INPUT,
        redirectUris: [`${connectedOrigin}/callback`],
      });
      expect((await connect(testClient(connectedApp, await environment.createClimber()))).response.status).toBe(200);
      const newOrigin = `https://${randomUUID()}.example.test`;
      const newApp = await register(await createDeveloper(), { ...APP_INPUT, redirectUris: [`${newOrigin}/callback`] });

      // Room for exactly the origins of apps with a climber connected: the snapshot is full, and the new app is left out.
      const [{ pairs }] = await db.execute<{ pairs: number }>(sql`
        select count(*)::int as pairs
        from oauth_client as client
        cross join lateral unnest(public.partner_https_redirect_origins(client.redirect_uris))
        where client.disabled is not true
          and client.client_discovery_id is null
          and not exists (select 1 from oauth_app_policy as policy where policy.client_id = client.client_id and policy.suspended_at is not null)
          and exists (
            select 1 from oauth_connections as connection
            where connection.client_id = client.client_id and connection.connected_at is not null and connection.revoked_at is null
          )`);
      const directory = createPartnerOriginDirectory(consoleDatabase, { snapshotLimit: pairs });
      const execute = vi.spyOn(consoleDatabase, 'execute');
      const error = vi.spyOn(logger, 'error');
      try {
        expect(await directory.isRegisteredOrigin(connectedOrigin)).toBe(true);
        expect(execute).toHaveBeenCalledTimes(1);
        expect(loggedFields(error.mock.calls, 'exceed the cache limit')).toEqual([{ limit: pairs }]);
        // Left out of the snapshot, so looked up, and the answer kept for a minute.
        expect(await directory.isRegisteredOrigin(newOrigin)).toBe(true);
        expect(execute).toHaveBeenCalledTimes(2);
        expect(await directory.isRegisteredOrigin(newOrigin)).toBe(true);
        expect(execute).toHaveBeenCalledTimes(2);
        expect(await directory.clientOwnsOrigin(newApp.app.clientId, newOrigin)).toBe(true);
        expect(await directory.clientOwnsOrigin(connectedApp.app.clientId, newOrigin)).toBe(false);
        const unknown = `https://${randomUUID()}.example.test`;
        expect(await directory.isRegisteredOrigin(unknown)).toBe(false);
        const lookups = execute.mock.calls.length;
        expect(await directory.isRegisteredOrigin(unknown)).toBe(false);
        expect(execute).toHaveBeenCalledTimes(lookups);
      } finally {
        execute.mockRestore();
        error.mockRestore();
      }
    });

    it('reads an origin stored before the URL rule as a browser sends it, in the snapshot and in a lookup', async () => {
      const host = `${randomUUID()}.example.test`;
      const created = await register(await createDeveloper(), {
        ...APP_INPUT,
        redirectUris: [`https://${host}/callback`],
      });
      // A row from before registration stored URIs as a URL parser prints them.
      await db
        .update(oauthClient)
        .set({ redirectUris: [`HTTPS://${host.toUpperCase()}:443/callback`] })
        .where(eq(oauthClient.clientId, created.app.clientId));
      const origin = `https://${host}`;
      expect(await createPartnerOriginDirectory(consoleDatabase).clientOwnsOrigin(created.app.clientId, origin)).toBe(
        true,
      );
      // A snapshot with no room: every answer is an indexed lookup.
      const error = vi.spyOn(logger, 'error');
      try {
        const lookups = createPartnerOriginDirectory(consoleDatabase, { snapshotLimit: 0 });
        expect(await lookups.clientOwnsOrigin(created.app.clientId, origin)).toBe(true);
        expect(await lookups.isRegisteredOrigin(`${origin}:443`)).toBe(true);
        expect(await lookups.isRegisteredOrigin(`http://${host}`)).toBe(false);
      } finally {
        error.mockRestore();
      }
    });
  });

  describe('caps', () => {
    it(`refuses app ${PARTNER_APPS_PER_DEVELOPER + 1} for one developer`, async () => {
      const developerId = await createDeveloper();
      for (let index = 0; index < PARTNER_APPS_PER_DEVELOPER; index += 1) {
        await register(developerId, { ...APP_INPUT, name: `Planner number ${index}` });
      }
      expect((await refusal(register(developerId))).reason).toBe('app_limit_reached');
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(PARTNER_APPS_PER_DEVELOPER);
      // Another developer is unaffected.
      expect((await register(await createDeveloper())).app.clientId).toBeTruthy();
    });

    it(`holds ${PARTNER_APPS_PER_DEVELOPER} apps when registrations race`, async () => {
      const developerId = await createDeveloper();
      const attempts = await Promise.allSettled(
        Array.from({ length: PARTNER_APPS_PER_DEVELOPER + 2 }, (_, index) =>
          register(developerId, { ...APP_INPUT, name: `Racing planner ${index}` }),
        ),
      );
      const refusals = attempts.flatMap((attempt) =>
        attempt.status === 'rejected' && attempt.reason instanceof PartnerRegistrationError
          ? [attempt.reason.reason]
          : [],
      );
      expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(PARTNER_APPS_PER_DEVELOPER);
      expect(refusals).toEqual(['app_limit_reached', 'app_limit_reached']);
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(PARTNER_APPS_PER_DEVELOPER);
      expect(await db.$count(oauthAppPolicy, eq(oauthAppPolicy.ownerUserId, developerId))).toBe(
        PARTNER_APPS_PER_DEVELOPER,
      );
    });

    it(`refuses app ${PARTNER_APP_REGISTRATIONS_PER_WINDOW + 1} in ${PARTNER_APP_REGISTRATION_WINDOW_DAYS} days, counting deleted apps`, async () => {
      const developerId = await createDeveloper();
      const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      // Registered and since deleted: inside the window, and older than it.
      await db.insert(partnerAppRegistrations).values([
        ...Array.from({ length: PARTNER_APP_REGISTRATIONS_PER_WINDOW - 2 }, () => ({
          clientId: `deleted-${randomUUID()}`,
          developerUserId: developerId,
          registeredAt: daysAgo(PARTNER_APP_REGISTRATION_WINDOW_DAYS - 1),
        })),
        ...Array.from({ length: 5 }, () => ({
          clientId: `deleted-${randomUUID()}`,
          developerUserId: developerId,
          registeredAt: daysAgo(PARTNER_APP_REGISTRATION_WINDOW_DAYS + 1),
        })),
      ]);
      // A real delete-and-recreate: the deleted app's row stays and still counts.
      const first = await register(developerId);
      expect(
        await runtime.registration.deleteApp(consoleDatabase, developerId, first.app.clientId, freshSignIn()),
      ).toBe(true);
      const [kept] = await db
        .select()
        .from(partnerAppRegistrations)
        .where(eq(partnerAppRegistrations.clientId, first.app.clientId));
      expect(kept).toMatchObject({ developerUserId: developerId });
      await register(developerId);
      expect((await refusal(register(developerId))).reason).toBe('registration_limit_reached');
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(1);
      expect(await db.$count(partnerAppRegistrations, eq(partnerAppRegistrations.developerUserId, developerId))).toBe(
        PARTNER_APP_REGISTRATIONS_PER_WINDOW + 5,
      );
    });

    it('refuses a banned developer inside the registration transaction, whatever the caller checked', async () => {
      const developerId = await createDeveloper();
      await db.insert(partnerDeveloperBans).values({ userId: developerId, reason: 'Spam apps', bannedBy: 'admin' });
      expect((await refusal(register(developerId))).reason).toBe('developer_banned');
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(0);
      await db
        .update(partnerDeveloperBans)
        .set({ liftedAt: new Date(), liftedBy: 'admin', liftReason: 'Appeal upheld' })
        .where(eq(partnerDeveloperBans.userId, developerId));
      expect((await register(developerId)).app.clientId).toBeTruthy();
    });

    it('refuses a registration that waited on the developer lock while a ban committed', async () => {
      const developerId = await createDeveloper();
      const adminId = await createDeveloper();
      await db.insert(communityRoles).values({ userId: adminId, role: 'admin' });
      const raw = postgres(getWorkerDatabaseUrl(), { max: 1, onnotice: () => {} });
      let banWritten!: () => void;
      const banHoldsLock = new Promise<void>((resolve) => {
        banWritten = resolve;
      });
      let commitBan!: () => void;
      const banMayCommit = new Promise<void>((resolve) => {
        commitBan = resolve;
      });
      // The real ban, held open after its writes, still holding the developer's lock.
      const holdingDatabase: PartnerModerationDatabase = {
        transaction: (work, config) =>
          db.transaction(async (transaction) => {
            const result = await work(transaction);
            banWritten();
            await banMayCommit;
            return result;
          }, config),
      };
      try {
        const ban = banPartnerDeveloper(holdingDatabase, {
          developerUserId: developerId,
          actorUserId: adminId,
          reason: 'Spam apps',
          apply: true,
          keyring: TEST_CONFIGURATION.secrets,
        });
        await banHoldsLock;
        const registering = register(developerId).then(
          () => null,
          (error: unknown) => error,
        );
        // A barrier on what the database says: the registration waits on the developer lock.
        const deadline = Date.now() + 10_000;
        for (;;) {
          const [row] = await raw<Array<{ waiting: number }>>`
            SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory'`;
          if (row.waiting >= 1) {
            break;
          }
          if (Date.now() > deadline) {
            throw new Error('The registration never waited on the developer lock');
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        commitBan();
        await ban;
        const refused = await registering;
        expect(refused).toBeInstanceOf(PartnerRegistrationError);
        expect((refused as PartnerRegistrationError).reason).toBe('developer_banned');
        expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(0);
      } finally {
        commitBan();
        await raw.end({ timeout: 5 });
      }
    });

    it(`refuses more than ${PARTNER_REDIRECT_URIS_PER_APP} redirect URIs`, async () => {
      const developerId = await createDeveloper();
      const redirectUris = Array.from(
        { length: PARTNER_REDIRECT_URIS_PER_APP + 1 },
        (_, index) => `https://planner.example.test/cb/${index}`,
      );
      expect((await refusal(register(developerId, { ...APP_INPUT, redirectUris }))).reason).toBe('invalid_input');
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(0);
    });
  });

  describe('the developer', () => {
    it('must have a verified email', async () => {
      const developerId = await createDeveloper({ verified: false });
      expect((await refusal(register(developerId))).reason).toBe('email_not_verified');
      expect(await db.$count(oauthClient, eq(oauthClient.userId, developerId))).toBe(0);
    });

    it('sees and changes only their own apps', async () => {
      const ownerId = await createDeveloper();
      const strangerId = await createDeveloper();
      const created = await register(ownerId);
      const { clientId } = created.app;

      expect(await runtime.registration.listApps(consoleDatabase, strangerId)).toEqual([]);
      expect(
        (
          await refusal(
            runtime.registration.updateApp(
              consoleDatabase,
              strangerId,
              clientId,
              { name: 'Taken over' },
              freshSignIn(),
            ),
          )
        ).reason,
      ).toBe('not_found');
      expect(
        (await refusal(runtime.registration.rotateSecret(consoleDatabase, strangerId, clientId, freshSignIn()))).reason,
      ).toBe('not_found');
      expect(await runtime.registration.deleteApp(consoleDatabase, strangerId, clientId, freshSignIn())).toBe(false);

      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, clientId));
      expect(row.name).toBe(APP_INPUT.name);
      const climber = await environment.createClimber();
      expect(await clientAuthenticates(testClient(created, climber))).toBe(true);
    });
  });

  describe('editing', () => {
    it('changes the publisher on the policy row, and never clears it', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const { clientId } = created.app;
      const renamed = await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        clientId,
        { publisherName: '  Planner   Labs Ltd ' },
        undefined,
      );
      expect(renamed).toMatchObject({ publisherName: 'Planner Labs Ltd', name: APP_INPUT.name });
      const [policy] = await db.select().from(oauthAppPolicy).where(eq(oauthAppPolicy.clientId, clientId));
      expect(policy.publisherName).toBe('Planner Labs Ltd');

      for (const [publisherName, reason] of [
        ['Boardsesh', 'name_reserved'],
        ['', 'invalid_input'],
        ['x', 'invalid_input'],
      ]) {
        const refused = await refusal(
          runtime.registration.updateApp(consoleDatabase, developerId, clientId, { publisherName }, undefined),
        );
        expect(refused.reason).toBe(reason);
      }
      // A null publisher means "keep it": with nothing else, there is nothing to change.
      expect(
        (
          await refusal(
            runtime.registration.updateApp(consoleDatabase, developerId, clientId, { publisherName: null }, undefined),
          )
        ).reason,
      ).toBe('invalid_input');
      const [listed] = await runtime.registration.listApps(consoleDatabase, developerId);
      expect(listed.publisherName).toBe('Planner Labs Ltd');
    });

    it('changes the developer fields and nothing the policy fixes', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const updated = await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        created.app.clientId,
        { name: 'Hangboard Planner 2', homepageUrl: null, redirectUris: ['https://planner.example.test/oauth/v2'] },
        freshSignIn(),
      );
      expect(updated).toMatchObject({
        name: 'Hangboard Planner 2',
        homepageUrl: null,
        privacyPolicyUrl: APP_INPUT.privacyPolicyUrl,
        redirectUris: ['https://planner.example.test/oauth/v2'],
      });
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, created.app.clientId));
      expect(row).toMatchObject({
        skipConsent: false,
        requirePKCE: true,
        tokenEndpointAuthMethod: 'client_secret_post',
      });
    });

    it('asks every climber again once the app gains a redirect URI, and keeps their tokens', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const created = await register(developerId);
      const client = testClient(created, climber);
      const sibling = testClient(await register(developerId, { ...APP_INPUT, name: 'Campus Board Log' }), climber);
      const issued = await connect(client);
      expect(issued.response.status).toBe(200);
      expect((await connect(sibling)).response.status).toBe(200);
      // Remembered: a confidential app on https comes straight back with a code.
      expect((await environment.authorize(client)).location).toContain('code=');

      const added = 'https://planner.example.test/oauth/added';
      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        client.clientId,
        { redirectUris: [...created.app.redirectUris, added] },
        freshSignIn(),
      );
      expect(await db.$count(oauthConsent, eq(oauthConsent.clientId, client.clientId))).toBe(0);
      for (const redirectUri of [client.redirectUri, added]) {
        const asked = await environment.authorize({ ...client, redirectUri });
        expect({ redirectUri, location: asked.location }).toEqual({
          redirectUri,
          location: expect.stringContaining(TEST_OAUTH_OPTIONS.consentPage),
        });
      }
      // Tokens already issued keep working, and Connected apps still lists what they read.
      const refreshed = await environment.refresh(client, issued.body.refresh_token!);
      expect(refreshed.response.status).toBe(200);
      const listed = (await listConnectedApps(consoleDatabase, climber.userId)).find(
        (app) => app.name === APP_INPUT.name,
      );
      expect([...(listed?.scopes ?? [])].sort()).toEqual(['offline_access', 'profile:read']);
      // The developer's other app keeps its consent.
      expect((await environment.authorize(sibling)).location).toContain('code=');

      // Approved again, a removal alone keeps consent: it opens nowhere new.
      expect((await connect(client)).response.status).toBe(200);
      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        client.clientId,
        { redirectUris: [added] },
        freshSignIn(),
      );
      expect(await db.$count(oauthConsent, eq(oauthConsent.clientId, client.clientId))).toBe(1);
      expect((await environment.authorize({ ...client, redirectUri: added })).location).toContain('code=');

      // One edit that drops a URI and adds another clears consent like an addition.
      const replacement = 'https://planner.example.test/oauth/replacement';
      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        client.clientId,
        { redirectUris: [replacement] },
        freshSignIn(),
      );
      expect(await db.$count(oauthConsent, eq(oauthConsent.clientId, client.clientId))).toBe(0);
      expect((await environment.authorize({ ...client, redirectUri: replacement })).location).toContain(
        TEST_OAUTH_OPTIONS.consentPage,
      );
    });

    it('keeps remembered consent through edits to the name, publisher, homepage and privacy policy', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const client = testClient(await register(developerId), climber);
      expect((await connect(client)).response.status).toBe(200);
      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        client.clientId,
        {
          name: 'Hangboard Planner Pro',
          publisherName: 'Planner Labs Ltd',
          homepageUrl: 'https://planner.example.test/pro',
          privacyPolicyUrl: 'https://planner.example.test/privacy-2',
        },
        undefined,
      );
      expect(await db.$count(oauthConsent, eq(oauthConsent.clientId, client.clientId))).toBe(1);
      expect((await environment.authorize(client)).location).toContain('code=');
    });

    it('holds an edit to the same redirect rules, for the app type it was registered with', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      for (const redirectUris of [
        ['http://127.0.0.1/callback'],
        ['com.example.app:/cb'],
        ['https://www.boardsesh.com/cb'],
      ]) {
        const refused = await refusal(
          runtime.registration.updateApp(
            consoleDatabase,
            developerId,
            created.app.clientId,
            { redirectUris },
            freshSignIn(),
          ),
        );
        expect(refused.reason).toBe('invalid_input');
      }
      expect(
        (
          await refusal(
            runtime.registration.updateApp(consoleDatabase, developerId, created.app.clientId, {}, freshSignIn()),
          )
        ).reason,
      ).toBe('invalid_input');
    });
  });

  describe('a suspended app', () => {
    it('cannot be edited, rotated or deleted by its developer', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const { clientId } = created.app;
      await db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, clientId));
      await db
        .update(oauthAppPolicy)
        .set({ suspendedAt: new Date(), suspensionReason: 'Phishing reports' })
        .where(eq(oauthAppPolicy.clientId, clientId));

      expect(
        (
          await refusal(
            runtime.registration.updateApp(consoleDatabase, developerId, clientId, { name: 'Clean' }, freshSignIn()),
          )
        ).reason,
      ).toBe('suspended');
      expect(
        (await refusal(runtime.registration.rotateSecret(consoleDatabase, developerId, clientId, freshSignIn())))
          .reason,
      ).toBe('suspended');
      expect(
        (await refusal(runtime.registration.deleteApp(consoleDatabase, developerId, clientId, freshSignIn()))).reason,
      ).toBe('suspended');
      const [listed] = await runtime.registration.listApps(consoleDatabase, developerId);
      expect(listed).toMatchObject({ clientId, suspensionReason: 'Phishing reports' });
      expect(listed.suspendedAt).toBeInstanceOf(Date);
    });
  });

  describe('accepting the current developer terms', () => {
    const OLD_TERMS = '2026-01-01';
    const OLD_ACCEPTED_AT = new Date('2026-01-01T12:00:00.000Z');

    /** An app whose policy row records older terms (or none, like an app registered before terms were recorded). */
    async function appOnOldTerms(developerId: string, termsVersion: string | null = OLD_TERMS) {
      const created = await register(developerId);
      await db
        .update(oauthAppPolicy)
        .set({ termsVersion, termsAcceptedAt: termsVersion === null ? null : OLD_ACCEPTED_AT })
        .where(eq(oauthAppPolicy.clientId, created.app.clientId));
      return created.app.clientId;
    }

    async function storedTerms(clientId: string) {
      const [policy] = await db
        .select({ termsVersion: oauthAppPolicy.termsVersion, termsAcceptedAt: oauthAppPolicy.termsAcceptedAt })
        .from(oauthAppPolicy)
        .where(eq(oauthAppPolicy.clientId, clientId));
      return policy;
    }

    /** The version argument is explicit: a refused `undefined` must not fall back to the current one. */
    function accept(developerId: string, clientId: string, ...version: [unknown] | []) {
      return runtime.registration.acceptTerms(
        consoleDatabase,
        developerId,
        clientId,
        version.length === 0 ? TEST_DEVELOPER_TERMS_VERSION : version[0],
      );
    }

    it('shows a new app as on the current terms', async () => {
      const created = await register(await createDeveloper());
      expect(created.app).toMatchObject({
        acceptedTermsVersion: TEST_DEVELOPER_TERMS_VERSION,
        acceptedTermsCurrent: true,
        canAcceptTerms: true,
      });
    });

    it('records the current version and the time for an app on older terms, or none', async () => {
      const developerId = await createDeveloper();
      for (const startingVersion of [OLD_TERMS, null]) {
        const clientId = await appOnOldTerms(developerId, startingVersion);
        const listed = (await runtime.registration.listApps(consoleDatabase, developerId)).find(
          (app) => app.clientId === clientId,
        );
        expect(listed).toMatchObject({
          acceptedTermsVersion: startingVersion,
          acceptedTermsCurrent: false,
          canAcceptTerms: true,
        });

        const accepted = await accept(developerId, clientId);
        expect(accepted).toMatchObject({
          clientId,
          acceptedTermsVersion: TEST_DEVELOPER_TERMS_VERSION,
          acceptedTermsCurrent: true,
          suspendedAt: null,
        });
        const stored = await storedTerms(clientId);
        expect(stored.termsVersion).toBe(TEST_DEVELOPER_TERMS_VERSION);
        expect(Math.abs(Date.now() - (stored.termsAcceptedAt as Date).getTime())).toBeLessThan(60_000);
      }
    });

    it('accepts again without writing, keeping the time of the first acceptance', async () => {
      const developerId = await createDeveloper();
      const clientId = await appOnOldTerms(developerId);
      await accept(developerId, clientId);
      const first = await storedTerms(clientId);
      const again = await accept(developerId, clientId);
      expect(again).toMatchObject({ acceptedTermsVersion: TEST_DEVELOPER_TERMS_VERSION, acceptedTermsCurrent: true });
      expect(await storedTerms(clientId)).toEqual(first);
    });

    it('counts a later version as current, and never moves an app back from it', async () => {
      const developerId = await createDeveloper();
      // Versions are ISO dates; this one sorts after TEST_DEVELOPER_TERMS_VERSION.
      const laterTerms = 'test-terms-2026-12-31';
      const clientId = await appOnOldTerms(developerId, laterTerms);
      const listed = (await runtime.registration.listApps(consoleDatabase, developerId)).find(
        (app) => app.clientId === clientId,
      );
      expect(listed).toMatchObject({ acceptedTermsVersion: laterTerms, acceptedTermsCurrent: true });
      expect(await accept(developerId, clientId)).toMatchObject({
        acceptedTermsVersion: laterTerms,
        acceptedTermsCurrent: true,
      });
      expect(await storedTerms(clientId)).toEqual({ termsVersion: laterTerms, termsAcceptedAt: OLD_ACCEPTED_AT });
    });

    it('refuses any version but the current one, and writes nothing', async () => {
      const developerId = await createDeveloper();
      const clientId = await appOnOldTerms(developerId);
      for (const version of [undefined, null, '', OLD_TERMS, `${TEST_DEVELOPER_TERMS_VERSION} `, 42]) {
        const refused = await refusal(accept(developerId, clientId, version));
        expect(refused.reason).toBe('invalid_input');
        expect(refused.message).toMatch(/not the current Boardsesh developer terms/);
      }
      expect(await storedTerms(clientId)).toEqual({ termsVersion: OLD_TERMS, termsAcceptedAt: OLD_ACCEPTED_AT });
    });

    it("refuses while the deployment's developer terms are a draft", async () => {
      const draftDatabase = createAuthorityDatabase('partner-registration-draft-accept');
      try {
        const draftRuntime = await createPartnerAuthorityRuntime(
          draftDatabase.database,
          { ...TEST_CONFIGURATION, developerTermsVersion: '2026-11-10-draft' },
          { logbook: { feed: db, snapshots: db }, close: () => draftDatabase.close() },
        );
        const developerId = await createDeveloper();
        const clientId = await appOnOldTerms(developerId);
        // The console hides the button: there is nothing to accept yet.
        expect((await draftRuntime.registration.listApps(consoleDatabase, developerId))[0]).toMatchObject({
          acceptedTermsCurrent: false,
          canAcceptTerms: false,
        });
        const refused = await refusal(
          draftRuntime.registration.acceptTerms(consoleDatabase, developerId, clientId, '2026-11-10-draft'),
        );
        expect(refused.reason).toBe('terms_unpublished');
        expect(refused.message).toMatch(/^Developer terms are not published yet/);
        expect(await storedTerms(clientId)).toEqual({ termsVersion: OLD_TERMS, termsAcceptedAt: OLD_ACCEPTED_AT });
      } finally {
        await draftDatabase.close();
      }
    });

    it("answers someone else's app as missing, and writes nothing", async () => {
      const ownerId = await createDeveloper();
      const clientId = await appOnOldTerms(ownerId);
      const refused = await refusal(accept(await createDeveloper(), clientId));
      expect(refused.reason).toBe('not_found');
      expect(await storedTerms(clientId)).toEqual({ termsVersion: OLD_TERMS, termsAcceptedAt: OLD_ACCEPTED_AT });
    });

    it('refuses a suspended app, and writes nothing', async () => {
      const developerId = await createDeveloper();
      const clientId = await appOnOldTerms(developerId);
      await db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, clientId));
      await db
        .update(oauthAppPolicy)
        .set({ suspendedAt: new Date(), suspensionReason: 'Phishing reports' })
        .where(eq(oauthAppPolicy.clientId, clientId));
      expect((await refusal(accept(developerId, clientId))).reason).toBe('suspended');
      expect(await storedTerms(clientId)).toEqual({ termsVersion: OLD_TERMS, termsAcceptedAt: OLD_ACCEPTED_AT });
    });

    it('refuses an app disabled without a suspension time, and writes nothing', async () => {
      const developerId = await createDeveloper();
      const clientId = await appOnOldTerms(developerId);
      await db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, clientId));
      expect((await runtime.registration.listApps(consoleDatabase, developerId))[0].canAcceptTerms).toBe(false);
      expect((await refusal(accept(developerId, clientId))).reason).toBe('suspended');
      expect(await storedTerms(clientId)).toEqual({ termsVersion: OLD_TERMS, termsAcceptedAt: OLD_ACCEPTED_AT });
    });

    it('refuses, and writes nothing, when the app is suspended between its read and its write', async () => {
      const developerId = await createDeveloper();
      const clientId = await appOnOldTerms(developerId);
      const raw = postgres(getWorkerDatabaseUrl(), { max: 2, onnotice: () => {} });
      const suspension = await raw.reserve();
      try {
        // An admin's suspension, written but not committed: the acceptance still
        // reads the app as active, then its UPDATE queues on the policy row.
        await suspension`BEGIN`;
        const [{ pid }] = await suspension<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
        await suspension`
          UPDATE oauth_app_policy SET suspended_at = now(), suspension_reason = 'Phishing reports'
          WHERE client_id = ${clientId}`;
        const accepting = accept(developerId, clientId).then(
          () => null,
          (error: unknown) => error,
        );
        // A barrier on what the database says: the acceptance waits behind the suspension.
        const deadline = Date.now() + 10_000;
        for (;;) {
          const [row] = await raw<Array<{ waiting: number }>>`
            SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
          if (row.waiting >= 1) {
            break;
          }
          if (Date.now() > deadline) {
            throw new Error('The acceptance never waited on the suspension');
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await suspension`COMMIT`;
        const refused = await accepting;
        expect(refused).toBeInstanceOf(PartnerRegistrationError);
        expect((refused as PartnerRegistrationError).reason).toBe('suspended');
      } finally {
        await suspension`ROLLBACK`.catch(() => undefined);
        suspension.release();
        await raw.end({ timeout: 5 });
      }
      expect(await storedTerms(clientId)).toEqual({ termsVersion: OLD_TERMS, termsAcceptedAt: OLD_ACCEPTED_AT });
    });

    it('refuses an app the managed policy does not describe, as an edit does, and writes nothing', async () => {
      const developerId = await createDeveloper();
      const clientId = await appOnOldTerms(developerId);
      // Set up by Boardsesh: consent skipped, which the console never allows.
      await db.update(oauthClient).set({ skipConsent: true }).where(eq(oauthClient.clientId, clientId));
      expect((await runtime.registration.listApps(consoleDatabase, developerId))[0].canAcceptTerms).toBe(false);
      const refused = await refusal(accept(developerId, clientId));
      expect(refused.reason).toBe('app_not_managed');
      expect(refused.message).toMatch(/^Boardsesh manages this app's settings/);
      expect(await storedTerms(clientId)).toEqual({ termsVersion: OLD_TERMS, termsAcceptedAt: OLD_ACCEPTED_AT });
    });

    it('refuses an app with no policy row instead of creating one', async () => {
      const developerId = await createDeveloper();
      const clientId = await appOnOldTerms(developerId);
      await db.delete(oauthAppPolicy).where(eq(oauthAppPolicy.clientId, clientId));
      expect((await runtime.registration.listApps(consoleDatabase, developerId))[0]).toMatchObject({
        acceptedTermsVersion: null,
        canAcceptTerms: false,
      });
      expect((await refusal(accept(developerId, clientId))).reason).toBe('app_not_managed');
      expect(await db.$count(oauthAppPolicy, eq(oauthAppPolicy.clientId, clientId))).toBe(0);
    });
  });

  describe('deleting', () => {
    it('ends every connection, token and pending code of that app only', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const doomed = testClient(await register(developerId), climber);
      const kept = testClient(await register(developerId, { ...APP_INPUT, name: 'Campus Board Log' }), climber);
      const doomedTokens = await connect(doomed);
      const keptTokens = await connect(kept);
      expect([doomedTokens.response.status, keptTokens.response.status]).toEqual([200, 200]);
      // A code issued and never redeemed: oauth_verification has no foreign key to
      // cascade from. Consent is remembered now, so the code comes straight back.
      const pending = await environment.authorize(doomed);
      const pendingCode = new URL(pending.location!).searchParams.get('code');
      const [connection] = await db
        .select({ id: oauthConnections.id })
        .from(oauthConnections)
        .where(eq(oauthConnections.clientId, doomed.clientId));
      const grantIds = (await db.select().from(oauthGrants).where(eq(oauthGrants.connectionId, connection.id))).map(
        (grant) => grant.authorizationCodeId,
      );
      expect(await db.$count(oauthVerification, eq(oauthVerification.identifier, grantIds.at(-1)!))).toBe(1);

      expect(await runtime.registration.deleteApp(consoleDatabase, developerId, doomed.clientId, freshSignIn())).toBe(
        true,
      );

      expect(await db.$count(oauthClient, eq(oauthClient.clientId, doomed.clientId))).toBe(0);
      expect(await db.$count(oauthAppPolicy, eq(oauthAppPolicy.clientId, doomed.clientId))).toBe(0);
      expect(await db.$count(oauthConnections, eq(oauthConnections.clientId, doomed.clientId))).toBe(0);
      expect(await db.$count(oauthAccessToken, eq(oauthAccessToken.clientId, doomed.clientId))).toBe(0);
      expect(await db.$count(oauthRefreshToken, eq(oauthRefreshToken.clientId, doomed.clientId))).toBe(0);
      for (const grantId of grantIds) {
        expect(await db.$count(oauthVerification, eq(oauthVerification.identifier, grantId))).toBe(0);
      }
      expect(pendingCode).toBeTruthy();

      expect((await environment.refresh(kept, keptTokens.body.refresh_token!)).response.status).toBe(200);
      expect(await runtime.registration.deleteApp(consoleDatabase, developerId, doomed.clientId, freshSignIn())).toBe(
        false,
      );
    });
  });

  describe('the connection count', () => {
    it('counts the climbers connected now, the way the caps count them', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      expect(created.app.activeConnections).toBe(0);
      const climber = await environment.createClimber();
      expect((await connect(testClient(created, climber))).response.status).toBe(200);
      // An approval nobody redeemed is not a connection.
      await environment.authorize(testClient(created, await environment.createClimber()));

      const [listed] = await runtime.registration.listApps(consoleDatabase, developerId);
      expect(listed.activeConnections).toBe(1);
      expect(
        (
          await runtime.registration.updateApp(
            consoleDatabase,
            developerId,
            created.app.clientId,
            { name: 'Renamed' },
            undefined,
          )
        ).activeConnections,
      ).toBe(1);

      await disconnectPartnerConnection(consoleDatabase, {
        userId: climber.userId,
        clientId: created.app.clientId,
        reason: 'climber_disconnect',
      });
      expect((await runtime.registration.listApps(consoleDatabase, developerId))[0].activeConnections).toBe(0);
    });
  });

  describe('deleting, in the partner lock order', () => {
    let raw: ReturnType<typeof postgres>;

    beforeAll(() => {
      raw = postgres(getWorkerDatabaseUrl(), { max: 4, onnotice: () => {} });
    });

    afterAll(async () => {
      await raw?.end({ timeout: 5 });
    });

    /** A barrier on what the database says, never on a clock. */
    async function waitForLockWaiters(minimum: number): Promise<void> {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const [row] = await raw<Array<{ waiting: number }>>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (row.waiting >= minimum) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`Fewer than ${minimum} sessions ever waited on a lock`);
    }

    it('answers a change queued behind the developer’s account deletion as the app being gone', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const deletion = await raw.reserve();
      try {
        // The account deletion holds the developer's row; the rotation queues on it.
        await deletion`BEGIN`;
        await deletion`SELECT 1 FROM users WHERE id = ${developerId} FOR UPDATE`;
        const rotating = runtime.registration
          .rotateSecret(consoleDatabase, developerId, created.app.clientId, freshSignIn())
          .then(
            () => 'rotated',
            (error: unknown) => error,
          );
        await waitForLockWaiters(1);
        await deletion`DELETE FROM users WHERE id = ${developerId}`;
        await deletion`COMMIT`;
        const outcome = await rotating;
        expect(outcome).toBeInstanceOf(PartnerRegistrationError);
        expect((outcome as PartnerRegistrationError).reason).toBe('not_found');
      } finally {
        await deletion`ROLLBACK`.catch(() => undefined);
        deletion.release();
      }
      expect(await db.$count(oauthClient, eq(oauthClient.clientId, created.app.clientId))).toBe(0);
    });

    it('makes a password reset racing an app delete wait for it, instead of deadlocking', async () => {
      // The reset trigger takes the climber's users row, then their connections
      // and consent screens. The delete takes users FOR SHARE before any of
      // those, so the two queue in one order instead of crossing.
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const { clientId } = created.app;
      expect((await connect(testClient(created, await environment.createClimber()))).response.status).toBe(200);
      expect((await connect(testClient(created, await environment.createClimber()))).response.status).toBe(200);
      const rows = await db
        .select({ id: oauthConnections.id, userId: oauthConnections.userId })
        .from(oauthConnections)
        .where(eq(oauthConnections.clientId, clientId));
      rows.sort((left, right) => {
        if (left.id < right.id) {
          return -1;
        } else {
          if (left.id > right.id) {
            return 1;
          } else {
            return 0;
          }
        }
      });
      // The delete locks connections in id order, so it parks on the first.
      const [held, target] = rows;
      await db.insert(oauthConsentInteractions).values({
        digest: `digest-${randomUUID()}`,
        userId: target.userId,
        authSessionId: `session-${randomUUID()}`,
        clientId,
        connectionGeneration: 1,
        expiresAt: new Date(Date.now() + 600_000),
      });

      const issuer = await raw.reserve();
      const reset = await raw.reserve();
      try {
        await issuer`BEGIN`;
        await issuer`SELECT 1 FROM oauth_connections WHERE id = ${held.id} FOR UPDATE`;
        const deleting = runtime.registration.deleteApp(consoleDatabase, developerId, clientId, freshSignIn());
        await waitForLockWaiters(1);
        await reset`BEGIN`;
        const resetting = reset`
          INSERT INTO user_credentials (user_id, password_hash) VALUES (${target.userId}, 'hash')
          ON CONFLICT (user_id) DO UPDATE SET password_hash = 'hash-' || now()::text`.then(
          () => 'written',
          (error: unknown) => getPostgresErrorCode(error),
        );
        await waitForLockWaiters(2);
        await issuer`ROLLBACK`;
        expect(await deleting).toBe(true);
        expect(await resetting).toBe('written');
        await reset`COMMIT`;
      } finally {
        await issuer`ROLLBACK`.catch(() => undefined);
        await reset`ROLLBACK`.catch(() => undefined);
        issuer.release();
        reset.release();
      }
    });

    it('gives way as busy, never deadlocking, to a consent answer holding a screen opened mid-delete', async () => {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const created = await register(developerId);
      expect((await connect(testClient(created, climber))).response.status).toBe(200);
      const { clientId } = created.app;
      const [connection] = await db
        .select({ id: oauthConnections.id })
        .from(oauthConnections)
        .where(eq(oauthConnections.clientId, clientId));

      const issuer = await raw.reserve();
      const answer = await raw.reserve();
      try {
        // An issuer holds the connection: the delete takes its climber and
        // screen locks, then queues on the connection.
        await issuer`BEGIN`;
        await issuer`SELECT 1 FROM oauth_connections WHERE id = ${connection.id} FOR UPDATE`;
        const deleting = runtime.registration.deleteApp(consoleDatabase, developerId, clientId, freshSignIn()).then(
          (deleted) => deleted,
          (error: unknown) => error,
        );
        await waitForLockWaiters(1);

        // A consent screen opened after the delete's first pass, and an answer
        // in consent's own order: the screen, then the connection.
        const digest = `digest-${randomUUID()}`;
        await db.insert(oauthConsentInteractions).values({
          digest,
          userId: climber.userId,
          authSessionId: `session-${randomUUID()}`,
          clientId,
          connectionGeneration: 0,
          expiresAt: new Date(Date.now() + 600_000),
        });
        await answer`BEGIN`;
        await answer`SELECT 1 FROM oauth_consent_interactions WHERE digest = ${digest} FOR UPDATE`;
        const answering = answer`SELECT 1 FROM oauth_connections WHERE id = ${connection.id} FOR UPDATE`.then(
          () => 'locked',
          (error: unknown) => error,
        );
        await waitForLockWaiters(2);

        await issuer`ROLLBACK`;
        const outcome = await deleting;
        // The delete refused to wait on the held screen (NOWAIT), so there was
        // no cycle for Postgres to break by aborting the climber's answer.
        expect(outcome).toBeInstanceOf(PartnerRegistrationError);
        expect((outcome as PartnerRegistrationError).reason).toBe('busy');
        expect(getPostgresErrorCode((outcome as PartnerRegistrationError).cause)).toBe('55P03');
        expect(await answering).toBe('locked');
        await answer`COMMIT`;
      } finally {
        await issuer`ROLLBACK`.catch(() => undefined);
        await answer`ROLLBACK`.catch(() => undefined);
        issuer.release();
        answer.release();
      }

      expect(await db.$count(oauthClient, eq(oauthClient.clientId, clientId))).toBe(1);
      // The developer's retry goes through, and takes the screen with the app.
      expect(await runtime.registration.deleteApp(consoleDatabase, developerId, clientId, freshSignIn())).toBe(true);
      expect(await db.$count(oauthConsentInteractions, eq(oauthConsentInteractions.clientId, clientId))).toBe(0);
    });
  });

  describe('a change to where codes and tokens go needs a sign-in from the last five minutes (#7598)', () => {
    const SIX_MINUTES_MS = 6 * 60 * 1000;
    const oldSignIn = (): WebSignInProof => ({ authenticatedAtMs: Date.now() - SIX_MINUTES_MS, linkGuarded: true });
    /** Sign-ins whose age nobody can prove: none at all (an app token, WebSocket), no time, or an unguarded one. */
    const unknownSignIns: Array<[string, WebSignInProof | undefined]> = [
      ['no sign-in at all', undefined],
      ['no sign-in time', { authenticatedAtMs: null, linkGuarded: true }],
      ['a sign-in made while links were unguarded', { authenticatedAtMs: Date.now(), linkGuarded: false }],
    ];

    /** A developer with one connected confidential app, so a refused change has consent and a secret to keep. */
    async function connectedApp() {
      const developerId = await createDeveloper();
      const climber = await environment.createClimber();
      const created = await register(developerId);
      const client = testClient(created, climber);
      expect((await connect(client)).response.status).toBe(200);
      return { developerId, created, client };
    }

    async function appState(clientId: string) {
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, clientId));
      return {
        row,
        consents: await db.$count(oauthConsent, eq(oauthConsent.clientId, clientId)),
        notices: noticesFor(clientId).length,
      };
    }

    it('refuses every sensitive change from a session signed in six minutes ago, and changes nothing', async () => {
      const { developerId, created, client } = await connectedApp();
      const { clientId } = created.app;
      const before = await appState(clientId);
      const attempts: Array<[string, () => Promise<unknown>]> = [
        [
          'adding a redirect URI',
          () =>
            runtime.registration.updateApp(
              consoleDatabase,
              developerId,
              clientId,
              { redirectUris: [...created.app.redirectUris, 'https://attacker.example.test/cb'] },
              oldSignIn(),
            ),
        ],
        [
          'replacing a redirect URI',
          () =>
            runtime.registration.updateApp(
              consoleDatabase,
              developerId,
              clientId,
              { redirectUris: ['https://attacker.example.test/cb'] },
              oldSignIn(),
            ),
        ],
        [
          'a rename carried with a redirect change',
          () =>
            runtime.registration.updateApp(
              consoleDatabase,
              developerId,
              clientId,
              { name: 'Renamed', redirectUris: ['https://attacker.example.test/cb'] },
              oldSignIn(),
            ),
        ],
        [
          'rotating the secret',
          () => runtime.registration.rotateSecret(consoleDatabase, developerId, clientId, oldSignIn()),
        ],
        ['deleting the app', () => runtime.registration.deleteApp(consoleDatabase, developerId, clientId, oldSignIn())],
      ];
      for (const [label, attempt] of attempts) {
        const refused = await refusal(attempt());
        expect({ label, reason: refused.reason }).toEqual({ label, reason: 'recent_sign_in_required' });
      }
      expect(await appState(clientId)).toEqual(before);
      // The secret the app holds still works: nothing was rotated.
      expect(await clientAuthenticates(client)).toBe(true);
    });

    it('refuses a removal too: it can break the app for every climber', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId, {
        ...APP_INPUT,
        redirectUris: ['https://planner.example.test/a', 'https://planner.example.test/b'],
      });
      const refused = await refusal(
        runtime.registration.updateApp(
          consoleDatabase,
          developerId,
          created.app.clientId,
          { redirectUris: ['https://planner.example.test/a'] },
          oldSignIn(),
        ),
      );
      expect(refused.reason).toBe('recent_sign_in_required');
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, created.app.clientId));
      expect(row.redirectUris).toEqual(['https://planner.example.test/a', 'https://planner.example.test/b']);
    });

    it.each(unknownSignIns)('refuses every sensitive change with %s', async (_label, signIn) => {
      const { developerId, created } = await connectedApp();
      const { clientId } = created.app;
      const before = await appState(clientId);
      const reasons = [
        (
          await refusal(
            runtime.registration.updateApp(
              consoleDatabase,
              developerId,
              clientId,
              { redirectUris: ['https://attacker.example.test/cb'] },
              signIn,
            ),
          )
        ).reason,
        (await refusal(runtime.registration.rotateSecret(consoleDatabase, developerId, clientId, signIn))).reason,
        (await refusal(runtime.registration.deleteApp(consoleDatabase, developerId, clientId, signIn))).reason,
      ];
      expect(reasons).toEqual(['recent_sign_in_required', 'recent_sign_in_required', 'recent_sign_in_required']);
      expect(await appState(clientId)).toEqual(before);
    });

    it('refuses a sign-in from before the last password change, however recent', async () => {
      const { developerId, created } = await connectedApp();
      // Signed in three minutes ago; the password changed 90 seconds ago, more
      // than the 60-second clock tolerance before a sign-in made now.
      await db.insert(userCredentials).values({
        userId: developerId,
        passwordHash: 'hash',
        updatedAt: new Date(Date.now() - 90_000),
      });
      const signedInBeforeTheChange = { authenticatedAtMs: Date.now() - 180_000, linkGuarded: true };
      expect(
        (
          await refusal(
            runtime.registration.rotateSecret(
              consoleDatabase,
              developerId,
              created.app.clientId,
              signedInBeforeTheChange,
            ),
          )
        ).reason,
      ).toBe('recent_sign_in_required');
      // Signing in again after the change is enough.
      const rotated = await runtime.registration.rotateSecret(
        consoleDatabase,
        developerId,
        created.app.clientId,
        freshSignIn(),
      );
      expect(rotated.clientSecret).toMatch(/^[A-Za-z]{32}$/);
    });

    it('lets edits that send nothing anywhere new through on an old session, and tells the developer', async () => {
      const { developerId, created, client } = await connectedApp();
      const { clientId } = created.app;
      const [developer] = await db.select({ email: users.email }).from(users).where(eq(users.id, developerId));
      const edited = await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        clientId,
        {
          name: 'Hangboard Planner Pro',
          publisherName: 'Planner Labs Ltd',
          homepageUrl: 'https://planner.example.test/pro',
          privacyPolicyUrl: 'https://planner.example.test/privacy-2',
          // The same list: not a redirect change.
          redirectUris: created.app.redirectUris,
        },
        oldSignIn(),
      );
      expect(edited).toMatchObject({
        name: 'Hangboard Planner Pro',
        publisherName: 'Planner Labs Ltd',
        redirectUris: created.app.redirectUris,
      });
      expect(
        await runtime.registration.updateApp(consoleDatabase, developerId, clientId, { name: 'No sign-in' }, undefined),
      ).toMatchObject({ name: 'No sign-in' });
      expect(await db.$count(oauthConsent, eq(oauthConsent.clientId, clientId))).toBe(1);
      // Each edit to what climbers read is told, by field and never by value.
      // Sending a value back unchanged is not a change.
      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        clientId,
        { name: 'No sign-in', publisherName: 'Planner Labs Ltd' },
        undefined,
      );
      const common = { developerEmail: developer.email, clientId, changedAt: expect.any(Date) };
      expect(noticesFor(clientId)).toEqual([
        { ...common, appName: APP_INPUT.name, change: 'app_registered' },
        {
          ...common,
          appName: 'Hangboard Planner Pro',
          change: 'details_changed',
          details: ['name', 'publisher', 'homepage', 'privacy_policy'],
        },
        { ...common, appName: 'No sign-in', change: 'details_changed', details: ['name'] },
      ]);
      expect(JSON.stringify(noticesFor(clientId))).not.toContain('planner.example.test');
      expect(await clientAuthenticates(client)).toBe(true);
    });

    it('tells a redirect change and a details change made together in one email', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const { clientId } = created.app;
      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        clientId,
        { name: 'Planner Two', redirectUris: ['https://planner.example.test/two'] },
        freshSignIn(),
      );
      expect(noticesFor(clientId).slice(1)).toEqual([
        expect.objectContaining({
          change: 'redirect_uris_changed',
          added: 1,
          removed: 1,
          details: ['name'],
          appName: 'Planner Two',
        }),
      ]);
    });

    it('keeps a name or redirect URI an older rule accepted when an edit sends it back unchanged', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId, {
        ...NATIVE_PUBLIC_INPUT,
        redirectUris: ['com.example.cli:/oauth/boardsesh'],
      });
      const { clientId } = created.app;
      // As an app registered under older rules would have them.
      const legacyName = 'Fingerboard ᏟLI';
      const legacyRedirect = 'com.example.cli://legacy.example.test/cb';
      await db
        .update(oauthClient)
        .set({ name: legacyName, redirectUris: [legacyRedirect] })
        .where(eq(oauthClient.clientId, clientId));
      const edited = await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        clientId,
        {
          name: legacyName,
          redirectUris: [legacyRedirect, 'com.example.cli:/oauth/new'],
          privacyPolicyUrl: 'https://cli.example.test/privacy-2',
        },
        freshSignIn(),
      );
      expect(edited).toMatchObject({
        name: legacyName,
        redirectUris: [legacyRedirect, 'com.example.cli:/oauth/new'],
        privacyPolicyUrl: 'https://cli.example.test/privacy-2',
      });
      // A new URI still meets today's rules, and so does a new name.
      const refusedUri = await refusal(
        runtime.registration.updateApp(
          consoleDatabase,
          developerId,
          clientId,
          { redirectUris: [legacyRedirect, 'com.example.cli://another.example.test/cb'] },
          freshSignIn(),
        ),
      );
      expect(refusedUri.message).toMatch(/has no host/);
      const refusedName = await refusal(
        runtime.registration.updateApp(
          consoleDatabase,
          developerId,
          clientId,
          { name: 'Fingerboard ᏟLI 2' },
          undefined,
        ),
      );
      expect(refusedName.message).toMatch(/cannot use "Ꮯ"/);
    });

    it('lets a developer who has just signed in make each change, and tells them by email after commit', async () => {
      const developerId = await createDeveloper();
      const [developer] = await db.select({ email: users.email }).from(users).where(eq(users.id, developerId));
      const created = await register(developerId, {
        ...APP_INPUT,
        redirectUris: ['https://planner.example.test/a', 'https://planner.example.test/b'],
      });
      const { clientId } = created.app;

      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        clientId,
        { redirectUris: ['https://planner.example.test/a', 'https://planner.example.test/c'] },
        freshSignIn(),
      );
      const rotated = await runtime.registration.rotateSecret(consoleDatabase, developerId, clientId, freshSignIn());
      expect(await runtime.registration.deleteApp(consoleDatabase, developerId, clientId, freshSignIn())).toBe(true);
      expect(await db.$count(oauthClient, eq(oauthClient.clientId, clientId))).toBe(0);

      const sent = noticesFor(clientId);
      const common = { developerEmail: developer.email, appName: APP_INPUT.name, clientId };
      expect(sent).toEqual([
        // Registering is not gated, so it is told instead.
        { ...common, change: 'app_registered', changedAt: expect.any(Date) },
        { ...common, change: 'redirect_uris_changed', added: 1, removed: 1, changedAt: expect.any(Date) },
        { ...common, change: 'secret_rotated', changedAt: expect.any(Date) },
        { ...common, change: 'app_deleted', changedAt: expect.any(Date) },
      ]);
      // No secret, old or new, and no redirect URI anyone chose.
      const serialized = JSON.stringify(sent);
      for (const value of [created.clientSecret, rotated.clientSecret, 'planner.example.test']) {
        expect(serialized).not.toContain(value);
      }
    });

    it.each<[string, PartnerAppChangeNotifier]>([
      [
        'rejects',
        async () => {
          throw new Error('SMTP is down');
        },
      ],
      [
        'throws before returning a promise',
        () => {
          throw new Error('Mailer not built');
        },
      ],
    ])('keeps every change, and returns the new secret, when the notifier %s', async (_label, notifyDeveloper) => {
      const failing = await createPartnerAuthorityRuntime(runtime.database, TEST_CONFIGURATION, {
        logbook: { feed: db, snapshots: db },
        close: async () => undefined,
        notifyDeveloper,
      });
      const warn = vi.spyOn(logger, 'warn');
      try {
        const developerId = await createDeveloper();
        const created = await failing.registration.createApp(consoleDatabase, developerId, APP_INPUT);
        const repointed = await failing.registration.updateApp(
          consoleDatabase,
          developerId,
          created.app.clientId,
          { redirectUris: ['https://planner.example.test/elsewhere'] },
          freshSignIn(),
        );
        expect(repointed.redirectUris).toEqual(['https://planner.example.test/elsewhere']);
        const rotated = await failing.registration.rotateSecret(
          consoleDatabase,
          developerId,
          created.app.clientId,
          freshSignIn(),
        );
        expect(rotated.clientSecret).toMatch(/^[A-Za-z]{32}$/);
        expect(rotated.clientSecret).not.toBe(created.clientSecret);
        expect(
          await failing.registration.deleteApp(consoleDatabase, developerId, created.app.clientId, freshSignIn()),
        ).toBe(true);
        await vi.waitFor(() =>
          expect(loggedFields(warn.mock.calls, 'could not be sent')).toEqual(
            ['app_registered', 'redirect_uris_changed', 'secret_rotated', 'app_deleted'].map((change) => ({
              change,
              clientId: created.app.clientId,
              errorName: 'Error',
            })),
          ),
        );
      } finally {
        warn.mockRestore();
      }
    });

    it('sends nothing to an address that is not verified, and logs no address', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const { clientId } = created.app;
      // Verified to register; unverified since, as after an email change.
      await db.update(users).set({ emailVerified: null }).where(eq(users.id, developerId));
      const warn = vi.spyOn(logger, 'warn');
      try {
        await runtime.registration.rotateSecret(consoleDatabase, developerId, clientId, freshSignIn());
        expect(await runtime.registration.deleteApp(consoleDatabase, developerId, clientId, freshSignIn())).toBe(true);
        expect(noticesFor(clientId).map((notice) => notice.change)).toEqual(['app_registered']);
        expect(loggedFields(warn.mock.calls, 'not verified')).toEqual([
          { change: 'secret_rotated', clientId },
          { change: 'app_deleted', clientId },
        ]);
        expect(JSON.stringify(warn.mock.calls)).not.toContain('@example.invalid');
      } finally {
        warn.mockRestore();
      }
    });

    it('refuses an edit to an app the managed policy does not describe before writing anything', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      const { clientId } = created.app;
      // As a row set up outside registration could be: no scope list, so every provider scope.
      await db.update(oauthClient).set({ scopes: null }).where(eq(oauthClient.clientId, clientId));
      const refused = await refusal(
        runtime.registration.updateApp(consoleDatabase, developerId, clientId, { name: 'Renamed' }, freshSignIn()),
      );
      expect(refused.reason).toBe('app_not_managed');
      expect(refused.message).toContain('support@boardsesh.com');
      const [row] = await db
        .select({ name: oauthClient.name })
        .from(oauthClient)
        .where(eq(oauthClient.clientId, clientId));
      expect(row.name).toBe(APP_INPUT.name);
    });

    it('never lists or edits an assistant known by a client metadata document, whoever it names', async () => {
      const developerId = await createDeveloper();
      const assistantId = `https://${randomUUID()}.example.test/oauth/client.json`;
      await db.insert(oauthClient).values({
        id: randomUUID(),
        clientId: assistantId,
        clientDiscoveryId: 'cimd',
        userId: developerId,
        redirectUris: ['http://127.0.0.1/callback'],
      });
      expect(await runtime.registration.listApps(consoleDatabase, developerId)).toEqual([]);
      expect(
        (
          await refusal(
            runtime.registration.updateApp(consoleDatabase, developerId, assistantId, { name: 'Mine' }, freshSignIn()),
          )
        ).reason,
      ).toBe('not_found');
    });

    it('tells a developer whose only proof is the developer email open registration asks for', async () => {
      const developerId = await createDeveloper({ verified: false });
      const [developer] = await db.select({ email: users.email }).from(users).where(eq(users.id, developerId));
      await db.insert(partnerDeveloperEmails).values({
        userId: developerId,
        email: developer.email,
        requestedAt: new Date(),
        verifiedAt: new Date(),
      });
      const created = await runtime.registration.createApp(consoleDatabase, developerId, APP_INPUT, {
        requireEmailProof: true,
      });
      const { clientId } = created.app;
      await runtime.registration.updateApp(
        consoleDatabase,
        developerId,
        clientId,
        { name: 'Proven Planner' },
        undefined,
      );
      await runtime.registration.rotateSecret(consoleDatabase, developerId, clientId, freshSignIn());
      expect(noticesFor(clientId).map((notice) => notice.change)).toEqual([
        'app_registered',
        'details_changed',
        'secret_rotated',
      ]);
    });
  });

  describe('the registration actor', () => {
    it('gives a provider client call no developer outside registration', async () => {
      const developerId = await createDeveloper();
      const created = await register(developerId);
      await expect(
        runtime.authority.api.rotateClientSecret({
          headers: new Headers(),
          body: { client_id: created.app.clientId },
        }),
      ).rejects.toThrow();
      const response = await runtime.handleRequest(
        new Request(`${TEST_CONFIGURATION.issuer}/oauth2/client/rotate-secret`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: TEST_CONFIGURATION.webOrigin },
          body: JSON.stringify({ client_id: created.app.clientId }),
        }),
      );
      expect(response.status).toBe(404);
      const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, created.app.clientId));
      const climber = await environment.createClimber();
      expect(row.clientSecret).toBeTruthy();
      expect(await clientAuthenticates(testClient(created, climber))).toBe(true);
    });
  });
});
