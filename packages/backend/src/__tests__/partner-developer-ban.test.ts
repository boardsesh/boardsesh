import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { communityRoles } from '@boardsesh/db/schema';
import { PARTNER_CONSOLE_DEVELOPER_BANNED } from '@boardsesh/auth-protocol/partner-oauth';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  oauthAccessToken,
  oauthAppPolicy,
  oauthClient,
  partnerAppSuspensionAudit,
  partnerDeveloperBans,
  partnerDeveloperEmails,
  users,
} from '@boardsesh/db/schema/auth';
import { db } from '../db/client';
import { redisClientManager } from '../redis/client';
import {
  createPartnerTestEnvironment,
  TEST_RESOURCE,
  type PartnerTestEnvironment,
  type TestClient,
} from '../auth/partner/__tests__/partner-fixture';
import { findPartnerApiPrincipal } from '../auth/partner/bearer';
import {
  banPartnerDeveloper,
  PartnerModerationError,
  suspendPartnerApp,
  unbanPartnerDeveloper,
  unsuspendPartnerApp,
} from '../auth/partner/moderation';
import { PARTNER_REGISTRATION_FLAG } from '../services/partner-registration-flag';
import { parsePartnerAdminArguments, runPartnerAdminCommand } from '../scripts/partner-app-admin';
import {
  __resetPartnerRegistrationDeploymentForTests,
  oauthClientMutations,
  oauthClientQueries,
} from '../graphql/resolvers/oauth-clients/partner-registration';
import { partnerWebhookMutations, partnerWebhookQueries } from '../graphql/resolvers/oauth-clients/partner-webhooks';

/**
 * A developer ban (docs/integrations/integration-platform.md, "Pausing
 * registration and banning a developer"): the console refuses every operation,
 * every app the account owns is suspended in the same transaction, and lifting
 * the ban leaves the apps suspended.
 */

const PARTNER_SECRET = '1:partner-oauth-test-secret-never-deployed-0123456789';
const TERMS_VERSION = 'ban-test-terms-1';
const BANNED = { extensions: { code: 'FORBIDDEN', reason: PARTNER_CONSOLE_DEVELOPER_BANNED } };

let environment: PartnerTestEnvironment;
let adminId: string;

beforeAll(async () => {
  await redisClientManager.connect();
  environment = await createPartnerTestEnvironment();
  adminId = randomUUID();
  await db.insert(users).values({ id: adminId, email: `${adminId}@example.invalid` });
  // Moderation acts only for an account with the global admin role.
  await db.insert(communityRoles).values({ userId: adminId, role: 'admin' });
});

beforeEach(() => {
  // A ban keys its address digest with the partner keyring, as the backend does.
  vi.stubEnv('PARTNER_OAUTH_SECRETS', PARTNER_SECRET);
});

afterAll(async () => {
  await environment?.close();
  await redisClientManager.disconnect();
  const { getPartnerAuthorityRuntime } = await import('../auth/partner/authority');
  await getPartnerAuthorityRuntime().then(
    (runtime) => runtime.close(),
    () => undefined,
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  __resetPartnerRegistrationDeploymentForTests();
});

/** `open`, with registration on and the test's own terms, as the deployment the console runs in. */
function openDeployment(): void {
  vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
  vi.stubEnv('PARTNER_OAUTH_SECRETS', PARTNER_SECRET);
  vi.stubEnv('PARTNER_DEVELOPER_TERMS_VERSION', TERMS_VERSION);
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', PARTNER_REGISTRATION_FLAG);
}

/** Signed in at www just now, so rotate and delete need no new sign-in. */
function context(userId: string): ConnectionContext {
  return {
    connectionId: `test-${randomUUID()}`,
    isAuthenticated: true,
    userId,
    webSignIn: { authenticatedAtMs: Date.now(), linkGuarded: true },
  };
}

/** A developer who has proven their address, with one app a climber is connected to. */
async function developerWithConnectedApp(): Promise<{ developerId: string; app: TestClient; accessToken: string }> {
  const owner = await environment.createClimber();
  await db.insert(partnerDeveloperEmails).values({
    userId: owner.userId,
    email: `${owner.userId}@example.invalid`,
    requestedAt: new Date(),
    verifiedAt: new Date(),
  });
  const app = await environment.createClient({ owner });
  const issued = await environment.issueTokens(app);
  return { developerId: owner.userId, app, accessToken: issued.access_token };
}

async function bearerCheck(clientId: string) {
  const [token] = await db
    .select({ token: oauthAccessToken.token })
    .from(oauthAccessToken)
    .where(eq(oauthAccessToken.clientId, clientId));
  return findPartnerApiPrincipal(environment.database, { accessTokenHash: token.token, resource: TEST_RESOURCE });
}

async function appState(clientId: string) {
  const [row] = await db
    .select({
      disabled: oauthClient.disabled,
      suspendedAt: oauthAppPolicy.suspendedAt,
      reason: oauthAppPolicy.suspensionReason,
    })
    .from(oauthClient)
    .leftJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClient.clientId))
    .where(eq(oauthClient.clientId, clientId));
  return row;
}

const APP_INPUT = {
  name: 'Hangboard Planner',
  publisherName: 'Planner Labs',
  homepageUrl: 'https://planner.example.test/',
  privacyPolicyUrl: 'https://planner.example.test/privacy',
  applicationType: 'WEB' as const,
  tokenEndpointAuthMethod: 'NONE' as const,
  redirectUris: ['https://planner.example.test/oauth/boardsesh'],
  acceptedTermsVersion: TERMS_VERSION,
};

describe('banning a developer', () => {
  it('suspends every app in one step, stops their tokens, and refuses every console operation', async () => {
    openDeployment();
    const { developerId, app } = await developerWithConnectedApp();
    const registered = await oauthClientMutations.createOAuthClient(
      undefined,
      { input: APP_INPUT },
      context(developerId),
    );
    const secondClientId = registered.client.clientId;
    expect((await bearerCheck(app.clientId)).principal?.clientId).toBe(app.clientId);

    const report = await banPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Phishing apps',
      apply: true,
    });
    expect(report).toMatchObject({
      command: 'ban',
      applied: true,
      changes: true,
      before: null,
      after: { reason: 'Phishing apps', bannedBy: adminId },
    });
    expect([...report.suspendedClientIds].sort()).toEqual([app.clientId, secondClientId].sort());

    // Both apps are suspended the way `suspend` does it, with an audit row each.
    for (const clientId of [app.clientId, secondClientId]) {
      expect(await appState(clientId)).toMatchObject({ disabled: true, reason: 'Phishing apps' });
      expect((await appState(clientId)).suspendedAt).toBeInstanceOf(Date);
      const [audit] = await db
        .select()
        .from(partnerAppSuspensionAudit)
        .where(eq(partnerAppSuspensionAudit.clientId, clientId));
      expect(audit).toMatchObject({ action: 'suspend', actorUserId: adminId, ownerUserId: developerId });
    }
    // The /v1 bearer check and the token endpoint refuse the app at once.
    expect(await bearerCheck(app.clientId)).toEqual({ refusal: 'client_disabled' });
    const issued = await environment.issueTokens(app).then(
      () => 'issued',
      () => 'refused',
    );
    expect(issued).toBe('refused');

    // Every console operation, reads, writes, webhooks and the email proof alike.
    const caller = context(developerId);
    const clientId = secondClientId;
    const operations: Array<[string, () => Promise<unknown>]> = [
      ['myOAuthClients', () => oauthClientQueries.myOAuthClients(undefined, {}, caller)],
      ['partnerDeveloperEmailStatus', () => oauthClientQueries.partnerDeveloperEmailStatus(undefined, {}, caller)],
      ['createOAuthClient', () => oauthClientMutations.createOAuthClient(undefined, { input: APP_INPUT }, caller)],
      [
        'updateOAuthClient',
        () => oauthClientMutations.updateOAuthClient(undefined, { input: { clientId, name: 'Renamed' } }, caller),
      ],
      [
        'acceptOAuthClientTerms',
        () =>
          oauthClientMutations.acceptOAuthClientTerms(
            undefined,
            { clientId, acceptedTermsVersion: TERMS_VERSION },
            caller,
          ),
      ],
      ['rotateOAuthClientSecret', () => oauthClientMutations.rotateOAuthClientSecret(undefined, { clientId }, caller)],
      ['deleteOAuthClient', () => oauthClientMutations.deleteOAuthClient(undefined, { clientId }, caller)],
      ['requestPartnerDeveloperEmail', () => oauthClientMutations.requestPartnerDeveloperEmail(undefined, {}, caller)],
      [
        'confirmPartnerDeveloperEmail',
        () => oauthClientMutations.confirmPartnerDeveloperEmail(undefined, { token: 'x'.repeat(43) }, caller),
      ],
      ['partnerWebhookSettings', () => partnerWebhookQueries.partnerWebhookSettings(undefined, { clientId }, caller)],
      [
        'partnerWebhookDeliveries',
        () => partnerWebhookQueries.partnerWebhookDeliveries(undefined, { clientId }, caller),
      ],
      [
        'updatePartnerWebhook',
        () =>
          partnerWebhookMutations.updatePartnerWebhook(
            undefined,
            { input: { clientId, url: 'https://planner.example.test/hooks', enabled: true } },
            caller,
          ),
      ],
      [
        'rotatePartnerWebhookSecret',
        () => partnerWebhookMutations.rotatePartnerWebhookSecret(undefined, { clientId }, caller),
      ],
      ['testPartnerWebhook', () => partnerWebhookMutations.testPartnerWebhook(undefined, { clientId }, caller)],
    ];
    for (const [name, operation] of operations) {
      const outcome = await operation().then(
        () => ({ name, refused: null }),
        (error: { extensions?: Record<string, unknown> }) => ({ name, refused: error.extensions ?? null }),
      );
      expect(outcome).toEqual({ name, refused: BANNED.extensions });
    }
    // Nothing was registered or deleted.
    expect(await db.$count(oauthAppPolicy, eq(oauthAppPolicy.ownerUserId, developerId))).toBe(2);
  });

  it('writes nothing on a dry run, refuses to unsuspend a banned developer’s app, and re-suspends one let back in', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    const dryRun = await banPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Spam apps',
      apply: false,
    });
    expect(dryRun).toMatchObject({ applied: false, changes: true, suspendedClientIds: [app.clientId] });
    expect(await db.$count(partnerDeveloperBans, eq(partnerDeveloperBans.userId, developerId))).toBe(0);
    expect((await appState(app.clientId)).disabled).toBe(false);

    const first = await banPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Spam apps',
      apply: true,
    });
    // The app stays down while the ban is in force: unsuspend says why and writes nothing.
    await expect(
      unsuspendPartnerApp(db, { clientId: app.clientId, actorUserId: adminId, reason: 'Mistake', apply: true }),
    ).rejects.toMatchObject({ reason: 'developer_banned' });
    expect((await appState(app.clientId)).disabled).toBe(true);
    // Let back in some other way (a hand edit): banning again suspends it again.
    await db.update(oauthClient).set({ disabled: false }).where(eq(oauthClient.clientId, app.clientId));
    const again = await banPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Spam apps, confirmed',
      apply: true,
    });
    expect(again).toMatchObject({ applied: true, suspendedClientIds: [app.clientId] });
    // Still the first ban: one row, its own time and reason.
    expect(again.before).toEqual(first.after);
    expect(await db.$count(partnerDeveloperBans, eq(partnerDeveloperBans.userId, developerId))).toBe(1);
    expect((await appState(app.clientId)).disabled).toBe(true);
    // Nothing left to do.
    expect(
      await banPartnerDeveloper(db, {
        developerUserId: developerId,
        actorUserId: adminId,
        reason: 'Spam',
        apply: true,
      }),
    ).toMatchObject({ applied: false, changes: false, suspendedClientIds: [] });
  });

  it('keeps an earlier suspension reason, and refuses an account or actor that does not exist', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    await suspendPartnerApp(db, {
      clientId: app.clientId,
      actorUserId: adminId,
      reason: 'Misleading name',
      apply: true,
    });
    await banPartnerDeveloper(db, { developerUserId: developerId, actorUserId: adminId, reason: 'Spam', apply: true });
    expect((await appState(app.clientId)).reason).toBe('Misleading name');

    await expect(
      banPartnerDeveloper(db, {
        developerUserId: `missing-${randomUUID()}`,
        actorUserId: adminId,
        reason: 'Spam',
        apply: true,
      }),
    ).rejects.toBeInstanceOf(PartnerModerationError);
    await expect(
      banPartnerDeveloper(db, {
        developerUserId: developerId,
        actorUserId: `missing-${randomUUID()}`,
        reason: 'Spam',
        apply: true,
      }),
    ).rejects.toMatchObject({ reason: 'account_not_found' });
    // An account without the global admin role cannot ban, the developer included.
    await expect(
      banPartnerDeveloper(db, { developerUserId: developerId, actorUserId: developerId, reason: 'Spam', apply: true }),
    ).rejects.toMatchObject({ reason: 'actor_not_admin' });
    // Without the keyring there is no way to record the address, so there is no ban.
    await expect(
      banPartnerDeveloper(db, {
        developerUserId: developerId,
        actorUserId: adminId,
        reason: 'Spam',
        apply: true,
        keyring: [],
      }),
    ).rejects.toMatchObject({ reason: 'keyring_unavailable' });
  });

  it('outlives the account: a new account with the same address is banned until the ban is lifted', async () => {
    openDeployment();
    const { developerId } = await developerWithConnectedApp();
    const [{ email }] = await db.select({ email: users.email }).from(users).where(eq(users.id, developerId));
    await banPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Spam apps',
      apply: true,
    });
    const [ban] = await db.select().from(partnerDeveloperBans).where(eq(partnerDeveloperBans.userId, developerId));
    // A keyed digest with its keyring version, never the address.
    expect(ban.emailDigest).toMatch(/^pb1\.1\.[0-9a-f]{64}$/);
    expect(ban.emailDigest).not.toContain(email);

    // The developer deletes the account; the ban row stays.
    await db.delete(users).where(eq(users.id, developerId));
    expect(await db.$count(partnerDeveloperBans, eq(partnerDeveloperBans.userId, developerId))).toBe(1);

    // A new account with the same address, in another case and with spaces around it.
    const returning = randomUUID();
    await db.insert(users).values({ id: returning, email: `  ${email.toUpperCase()} ` });
    await db.insert(partnerDeveloperEmails).values({
      userId: returning,
      email: `  ${email.toUpperCase()} `,
      requestedAt: new Date(),
      verifiedAt: new Date(),
    });
    const caller = context(returning);
    await expect(oauthClientMutations.requestPartnerDeveloperEmail(undefined, {}, caller)).rejects.toMatchObject(
      BANNED,
    );
    await expect(oauthClientMutations.createOAuthClient(undefined, { input: APP_INPUT }, caller)).rejects.toMatchObject(
      BANNED,
    );
    expect(await db.$count(oauthClient, eq(oauthClient.userId, returning))).toBe(0);

    // An admin lifts it through the new account: its address matches the deleted account's ban.
    const dryRun = await unbanPartnerDeveloper(db, {
      developerUserId: returning,
      actorUserId: adminId,
      reason: 'Appeal upheld',
      apply: false,
    });
    expect(dryRun).toMatchObject({
      applied: false,
      changes: true,
      liftedBans: [{ banId: ban.id, userId: developerId, matchedBy: 'address', reason: 'Spam apps' }],
    });
    const lifted = await unbanPartnerDeveloper(db, {
      developerUserId: returning,
      actorUserId: adminId,
      reason: 'Appeal upheld',
      apply: true,
    });
    expect(lifted).toMatchObject({
      applied: true,
      liftedBans: [{ banId: ban.id, userId: developerId, matchedBy: 'address' }],
    });
    const [history] = await db.select().from(partnerDeveloperBans).where(eq(partnerDeveloperBans.id, ban.id));
    expect(history).toMatchObject({ liftedBy: adminId, liftReason: 'Appeal upheld' });
    // The same address may come back.
    await expect(oauthClientQueries.myOAuthClients(undefined, {}, caller)).resolves.toEqual([]);
  });

  it('lifts the ban of a deleted account by its own id', async () => {
    const { developerId } = await developerWithConnectedApp();
    await banPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Spam apps',
      apply: true,
    });
    await db.delete(users).where(eq(users.id, developerId));

    const lifted = await unbanPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Appeal upheld',
      apply: true,
    });
    expect(lifted).toMatchObject({
      applied: true,
      changes: true,
      apps: [],
      liftedBans: [{ userId: developerId, matchedBy: 'account', reason: 'Spam apps' }],
    });
    expect(
      await db.$count(
        partnerDeveloperBans,
        and(eq(partnerDeveloperBans.userId, developerId), isNull(partnerDeveloperBans.liftedAt)),
      ),
    ).toBe(0);
    // Still an admin's job, and an id with no account and no ban is still a typo.
    const notAdmin = randomUUID();
    await db.insert(users).values({ id: notAdmin, email: `${notAdmin}@example.invalid` });
    await expect(
      unbanPartnerDeveloper(db, { developerUserId: developerId, actorUserId: notAdmin, reason: 'x', apply: true }),
    ).rejects.toMatchObject({ reason: 'actor_not_admin' });
    await expect(
      unbanPartnerDeveloper(db, {
        developerUserId: `missing-${randomUUID()}`,
        actorUserId: adminId,
        reason: 'x',
        apply: true,
      }),
    ).rejects.toMatchObject({ reason: 'account_not_found' });
  });

  it('runs from the admin command line', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    const command = parsePartnerAdminArguments([
      'ban',
      '--user-id',
      developerId,
      '--actor',
      adminId,
      '--reason',
      'Phishing apps',
      '--apply',
    ]);
    await expect(runPartnerAdminCommand(db, command)).resolves.toMatchObject({ command: 'ban', applied: true });
    expect((await appState(app.clientId)).disabled).toBe(true);
    const lift = parsePartnerAdminArguments([
      'unban',
      '--user-id',
      developerId,
      '--actor',
      adminId,
      '--reason',
      'Appeal upheld',
      '--apply',
    ]);
    await expect(runPartnerAdminCommand(db, lift)).resolves.toMatchObject({ command: 'unban', applied: true });
  });
});

describe('lifting a ban', () => {
  it('opens the console again, keeps the ban on record, and leaves every app suspended until unsuspended', async () => {
    openDeployment();
    const { developerId, app } = await developerWithConnectedApp();
    await banPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Spam apps',
      apply: true,
    });

    const lifted = await unbanPartnerDeveloper(db, {
      developerUserId: developerId,
      actorUserId: adminId,
      reason: 'Appeal upheld',
      apply: true,
    });
    expect(lifted).toMatchObject({
      command: 'unban',
      applied: true,
      before: { reason: 'Spam apps', bannedBy: adminId },
      after: null,
      suspendedClientIds: [],
      apps: [{ clientId: app.clientId, suspended: true }],
    });
    const [history] = await db.select().from(partnerDeveloperBans).where(eq(partnerDeveloperBans.userId, developerId));
    expect(history).toMatchObject({ liftedBy: adminId, liftReason: 'Appeal upheld' });
    expect(history.liftedAt).toBeInstanceOf(Date);
    expect(
      await db.$count(
        partnerDeveloperBans,
        and(eq(partnerDeveloperBans.userId, developerId), isNull(partnerDeveloperBans.liftedAt)),
      ),
    ).toBe(0);

    // The console answers again, and shows the app as suspended, with the ban's reason.
    const listed = await oauthClientQueries.myOAuthClients(undefined, {}, context(developerId));
    expect(listed).toMatchObject([{ clientId: app.clientId, suspensionReason: 'Spam apps' }]);
    expect(listed[0].suspendedAt).not.toBeNull();
    expect(await bearerCheck(app.clientId)).toEqual({ refusal: 'client_disabled' });
    // A new app registers again.
    await expect(
      oauthClientMutations.createOAuthClient(undefined, { input: APP_INPUT }, context(developerId)),
    ).resolves.toMatchObject({ clientSecret: null });

    // Unsuspending the app brings its tokens back.
    await unsuspendPartnerApp(db, {
      clientId: app.clientId,
      actorUserId: adminId,
      reason: 'Appeal upheld',
      apply: true,
    });
    expect((await bearerCheck(app.clientId)).principal?.clientId).toBe(app.clientId);

    // Lifting again changes nothing; a second ban is a second row.
    expect(
      await unbanPartnerDeveloper(db, { developerUserId: developerId, actorUserId: adminId, reason: 'x', apply: true }),
    ).toMatchObject({ applied: false, changes: false });
    await banPartnerDeveloper(db, { developerUserId: developerId, actorUserId: adminId, reason: 'Again', apply: true });
    expect(await db.$count(partnerDeveloperBans, eq(partnerDeveloperBans.userId, developerId))).toBe(2);
  });
});
