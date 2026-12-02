import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS } from '@boardsesh/auth-protocol/auth-time';
import {
  PARTNER_CONSOLE_DEVELOPER_BANNED,
  PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED,
} from '@boardsesh/auth-protocol/partner-oauth';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { communityRoles, partnerAppCapAudit } from '@boardsesh/db/schema/app';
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
  TEST_OAUTH_OPTIONS,
  TEST_RESOURCE,
  type PartnerTestEnvironment,
  type TestClient,
} from '../auth/partner/__tests__/partner-fixture';
import { findPartnerApiPrincipal } from '../auth/partner/bearer';
import { banPartnerDeveloper } from '../auth/partner/moderation';
import { createContext, removeContext } from '../graphql/context';
import { logger } from '../utils/logger';
import { PARTNER_REGISTRATION_FLAG } from '../services/partner-registration-flag';
import type { PartnerModerationNotice } from '../email/partner-app-emails';
import {
  adminPartnerAppMutations,
  adminPartnerAppQueries,
} from '../graphql/resolvers/oauth-clients/admin-partner-apps';
import {
  adminPartnerModerationMutations as moderation,
  adminPartnerModerationQueries,
} from '../graphql/resolvers/oauth-clients/admin-partner-moderation';
import {
  __resetPartnerRegistrationDeploymentForTests,
  oauthClientQueries,
} from '../graphql/resolvers/oauth-clients/partner-registration';
import { createUser } from '../auth/partner/__tests__/revocation-fixtures';

const sendModerationEmail = vi.hoisted(() => vi.fn(async (_notice: PartnerModerationNotice) => undefined));
vi.mock('../email/partner-app-emails', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../email/partner-app-emails')>()),
  sendPartnerModerationEmail: sendModerationEmail,
}));

/**
 * The admin page's moderation operations (docs/integrations/integration-platform.md,
 * "Admin commands"): the same service functions as the command line, run as
 * the signed-in global admin, with an email to the developer once committed.
 */

const PARTNER_SECRET = '1:partner-oauth-test-secret-never-deployed-0123456789';

let environment: PartnerTestEnvironment;
let admin: ConnectionContext;
let adminName: string;

beforeAll(async () => {
  await redisClientManager.connect();
  environment = await createPartnerTestEnvironment();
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

beforeEach(async () => {
  // A ban keeps an address digest keyed by the partner keyring, as on the backend.
  vi.stubEnv('PARTNER_OAUTH_SECRETS', PARTNER_SECRET);
  sendModerationEmail.mockReset().mockResolvedValue(undefined);
  const userId = await createUser('moderation-admin');
  adminName = `Admin ${userId.slice(0, 8)}`;
  await db.update(users).set({ name: adminName }).where(eq(users.id, userId));
  await db.insert(communityRoles).values({ userId, role: 'admin', boardType: null });
  admin = signedInAt(userId, Date.now());
});

/** An HTTP request from a www session signed in at `authenticatedAtMs`. */
function signedInAt(userId: string, authenticatedAtMs: number): ConnectionContext {
  return {
    userId,
    isAuthenticated: true,
    connectionId: randomUUID(),
    transport: 'http',
    webSignIn: { authenticatedAtMs, linkGuarded: true },
  } as ConnectionContext;
}

afterEach(() => {
  vi.unstubAllEnvs();
  __resetPartnerRegistrationDeploymentForTests();
});

/** A developer with a proven address and one app a climber is connected to. */
async function developerWithConnectedApp(options: { verified?: boolean } = {}) {
  const owner = await environment.createClimber();
  if (options.verified ?? true) {
    await db.insert(partnerDeveloperEmails).values({
      userId: owner.userId,
      email: `${owner.userId}@example.invalid`,
      requestedAt: new Date(),
      verifiedAt: new Date(),
    });
  }
  const app = await environment.createClient({ owner });
  await environment.issueTokens(app);
  return { developerId: owner.userId, app };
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
    .select({ disabled: oauthClient.disabled, suspendedAt: oauthAppPolicy.suspendedAt })
    .from(oauthClient)
    .leftJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClient.clientId))
    .where(eq(oauthClient.clientId, clientId));
  return { disabled: row.disabled === true, suspended: row.suspendedAt !== null };
}

function suspend(clientId: string, extra: Record<string, unknown> = {}, ctx = admin) {
  return moderation.suspendPartnerApp(null, { input: { clientId, reason: 'Phishing reports', ...extra } }, ctx);
}

function unsuspend(clientId: string, extra: Record<string, unknown> = {}, ctx = admin) {
  return moderation.unsuspendPartnerApp(null, { input: { clientId, reason: 'Report withdrawn', ...extra } }, ctx);
}

function ban(developerUserId: string, extra: Record<string, unknown> = {}, ctx = admin) {
  return moderation.banPartnerDeveloper(null, { input: { developerUserId, reason: 'Spam apps', ...extra } }, ctx);
}

function unban(developerUserId: string, ctx = admin) {
  return moderation.unbanPartnerDeveloper(null, { input: { developerUserId, reason: 'Appeal upheld' } }, ctx);
}

/** The notices the mutations handed to the mailer. */
function sentNotices(): PartnerModerationNotice[] {
  return sendModerationEmail.mock.calls.map(([notice]) => notice);
}

describe('who may moderate', () => {
  it('refuses signed-out visitors, ordinary accounts and board-scoped admins at requireAdmin, and changes nothing', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    const scopedAdmin = await createUser('scoped-admin');
    await db.insert(communityRoles).values({ userId: scopedAdmin, role: 'admin', boardType: 'kilter' });
    // Each caller has a fresh www sign-in, so the only thing that can refuse it
    // first is `requireAdmin`; the service's own actor check words it differently.
    const signedOut = { isAuthenticated: false, connectionId: randomUUID() } as ConnectionContext;
    const callers: Array<[ConnectionContext, string]> = [
      [signedOut, 'Authentication required to perform this operation'],
      [signedInAt(await createUser('ordinary'), Date.now()), 'Admin role required for this operation'],
      [signedInAt(scopedAdmin, Date.now()), 'Admin role required for this operation'],
    ];
    for (const [context, refusal] of callers) {
      await expect(suspend(app.clientId, {}, context)).rejects.toThrow(refusal);
      await expect(unsuspend(app.clientId, {}, context)).rejects.toThrow(refusal);
      await expect(ban(developerId, {}, context)).rejects.toThrow(refusal);
      await expect(unban(developerId, context)).rejects.toThrow(refusal);
      await expect(
        adminPartnerModerationQueries.adminPartnerAppHistory(null, { clientId: app.clientId }, context),
      ).rejects.toThrow(refusal);
    }
    expect(await appState(app.clientId)).toEqual({ disabled: false, suspended: false });
    expect(await db.$count(partnerDeveloperBans, eq(partnerDeveloperBans.userId, developerId))).toBe(0);
    expect(sendModerationEmail).not.toHaveBeenCalled();
  });

  it('needs a www sign-in from the last five minutes to suspend or ban, but not to put things back', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    const adminId = admin.userId!;
    const refusal = { extensions: { code: 'FORBIDDEN', reason: PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED } };
    // A native app token: HTTP, but no www sign-in on the context.
    const nativeToken = { userId: adminId, isAuthenticated: true, connectionId: randomUUID(), transport: 'http' };
    // A WebSocket connection, built the way the socket server builds it: never a www sign-in.
    const webSocket = createContext({ isAuthenticated: true, userId: adminId });
    const stale = signedInAt(adminId, Date.now() - (PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS + 60) * 1000);
    try {
      for (const context of [nativeToken as ConnectionContext, webSocket, stale]) {
        await expect(suspend(app.clientId, {}, context)).rejects.toMatchObject(refusal);
        await expect(ban(developerId, {}, context)).rejects.toMatchObject(refusal);
      }
      expect(await appState(app.clientId)).toEqual({ disabled: false, suspended: false });
      expect(await db.$count(partnerDeveloperBans, eq(partnerDeveloperBans.userId, developerId))).toBe(0);
      expect(await db.$count(partnerAppSuspensionAudit, eq(partnerAppSuspensionAudit.clientId, app.clientId))).toBe(0);

      // Unsuspend and unban stay quick: any admin credential will do.
      await suspend(app.clientId);
      await expect(unsuspend(app.clientId, {}, webSocket)).resolves.toMatchObject({ changed: true });
      await ban(developerId);
      await expect(unban(developerId, nativeToken as ConnectionContext)).resolves.toMatchObject({ changed: true });
    } finally {
      removeContext(webSocket.connectionId);
    }
  });

  it('refuses to ban the acting admin or another global admin, dry run included', async () => {
    const otherAdmin = await environment.createClimber();
    await db.insert(communityRoles).values({ userId: otherAdmin.userId, role: 'admin', boardType: null });
    const adminApp = await environment.createClient({ owner: otherAdmin });
    const refusal = { extensions: { code: 'FORBIDDEN', reason: 'TARGET_IS_ADMIN' } };
    await expect(ban(admin.userId!)).rejects.toMatchObject(refusal);
    await expect(ban(otherAdmin.userId)).rejects.toMatchObject(refusal);
    await expect(
      banPartnerDeveloper(db, {
        developerUserId: otherAdmin.userId,
        actorUserId: admin.userId!,
        reason: 'Spam',
        apply: false,
      }),
    ).rejects.toMatchObject({ reason: 'target_is_admin' });
    expect(await db.$count(partnerDeveloperBans, eq(partnerDeveloperBans.userId, otherAdmin.userId))).toBe(0);
    expect(await appState(adminApp.clientId)).toEqual({ disabled: false, suspended: false });

    // The directory says which apps are Boardsesh's own, as a yes or no only.
    const listed = await adminPartnerAppQueries.adminPartnerApps(null, { input: { query: adminApp.clientId } }, admin);
    expect(listed.apps[0]).toMatchObject({ clientId: adminApp.clientId, ownerIsAdmin: true });
    const { app } = await developerWithConnectedApp();
    const ordinary = await adminPartnerAppQueries.adminPartnerApps(null, { input: { query: app.clientId } }, admin);
    expect(ordinary.apps[0]).toMatchObject({ clientId: app.clientId, ownerIsAdmin: false });
  });
});

describe('suspending and unsuspending an app', () => {
  it('stops the bearer check, token refresh and consent, records the admin, and emails the developer', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    const climber = await environment.createClimber();
    const consentClient = await environment.createClient({ skipConsent: false });
    const pending = await environment.authorize(consentClient, { climber });
    expect(pending.location).toContain(TEST_OAUTH_OPTIONS.consentPage);
    const oauthQuery = new URL(pending.location!).searchParams.toString();

    const result = await suspend(app.clientId, { developerMessage: '  Write to us about the reports.  ' });
    await suspend(consentClient.clientId);
    expect(result.changed).toBe(true);
    expect(result.app).toMatchObject({
      clientId: app.clientId,
      disabled: true,
      suspensionReason: 'Phishing reports',
      suspendedByUserId: admin.userId,
      suspendedByName: adminName,
      ownerBan: null,
    });

    expect(await bearerCheck(app.clientId)).toEqual({ refusal: 'client_disabled' });
    const consent = await environment.consent(climber, { accept: true, oauth_query: oauthQuery });
    expect(consent.body.error).toBe('app_suspended');
    expect((await environment.authorize(app)).location ?? '').not.toContain('code=');

    const [audit] = await db
      .select()
      .from(partnerAppSuspensionAudit)
      .where(eq(partnerAppSuspensionAudit.clientId, app.clientId));
    expect(audit).toMatchObject({
      action: 'suspend',
      actorUserId: admin.userId,
      ownerUserId: developerId,
      reason: 'Phishing reports',
    });

    const [notice] = sentNotices();
    expect(notice).toMatchObject({
      action: 'app_suspended',
      clientId: app.clientId,
      developerEmail: `${developerId}@example.invalid`,
      developerMessage: 'Write to us about the reports.',
    });
    // The internal reason never reaches the email.
    expect(JSON.stringify(sentNotices())).not.toContain('Phishing reports');
  });

  it('unsuspends with the tokens intact, records the admin, and emails the developer', async () => {
    const { app } = await developerWithConnectedApp();
    await suspend(app.clientId);
    sendModerationEmail.mockClear();

    const result = await unsuspend(app.clientId);
    expect(result).toMatchObject({
      changed: true,
      app: { disabled: false, suspendedAt: null, suspendedByUserId: null },
    });
    expect((await bearerCheck(app.clientId)).principal?.clientId).toBe(app.clientId);
    const audits = await db
      .select()
      .from(partnerAppSuspensionAudit)
      .where(eq(partnerAppSuspensionAudit.clientId, app.clientId))
      .orderBy(partnerAppSuspensionAudit.id);
    expect(audits.map((row) => [row.action, row.actorUserId, row.reason])).toEqual([
      ['suspend', admin.userId, 'Phishing reports'],
      ['unsuspend', admin.userId, 'Report withdrawn'],
    ]);
    expect(sentNotices()).toMatchObject([
      { action: 'app_unsuspended', clientId: app.clientId, developerMessage: null },
    ]);
  });

  it('sends nothing when nothing changed, or when only the reason changed', async () => {
    const { app } = await developerWithConnectedApp();
    expect((await unsuspend(app.clientId)).changed).toBe(false);
    await suspend(app.clientId);
    const again = await suspend(app.clientId, { reason: 'Phishing, confirmed' });
    expect(again).toMatchObject({ changed: true, app: { suspensionReason: 'Phishing, confirmed' } });
    expect(sentNotices().map((notice) => notice.action)).toEqual(['app_suspended']);
  });

  it('keeps the suspension when the email fails, and skips an unproven address', async () => {
    const { app } = await developerWithConnectedApp();
    sendModerationEmail.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(suspend(app.clientId)).resolves.toMatchObject({ changed: true });
    expect(await appState(app.clientId)).toEqual({ disabled: true, suspended: true });

    const unproven = await developerWithConnectedApp({ verified: false });
    sendModerationEmail.mockClear();
    await expect(suspend(unproven.app.clientId)).resolves.toMatchObject({ changed: true });
    expect(sendModerationEmail).not.toHaveBeenCalled();
  });

  it('sends one developer at most five moderation emails an hour, and still moderates past that', async () => {
    const { app } = await developerWithConnectedApp();
    const warn = vi.spyOn(logger, 'warn');
    try {
      for (let round = 0; round < 3; round += 1) {
        await expect(suspend(app.clientId)).resolves.toMatchObject({ changed: true });
        await expect(unsuspend(app.clientId)).resolves.toMatchObject({ changed: true });
      }
      expect(sendModerationEmail).toHaveBeenCalledTimes(5);
      expect(await appState(app.clientId)).toEqual({ disabled: false, suspended: false });
      expect(JSON.stringify(warn.mock.calls)).toContain('hourly maximum');
    } finally {
      warn.mockRestore();
    }
  });

  it('suspends a client the directory never lists, such as a client-metadata client with no owner', async () => {
    // A gym MCP client-metadata registration: an oauth_client row with no user and no policy row.
    const clientId = `https://gym-tools.example.test/client-${randomUUID()}.json`;
    await db.insert(oauthClient).values({
      id: randomUUID(),
      clientId,
      userId: null,
      redirectUris: ['https://gym-tools.example.test/callback'],
    });
    const result = await suspend(clientId);
    expect(result).toEqual({ changed: true, app: null });
    const [row] = await db
      .select({ disabled: oauthClient.disabled })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId));
    expect(row.disabled).toBe(true);
    const [audit] = await db
      .select()
      .from(partnerAppSuspensionAudit)
      .where(eq(partnerAppSuspensionAudit.clientId, clientId));
    expect(audit).toMatchObject({ action: 'suspend', ownerUserId: null, actorUserId: admin.userId });
    // No owner, so no email, and no account a ban could reach.
    expect(sendModerationEmail).not.toHaveBeenCalled();
    await expect(unsuspend(clientId)).resolves.toEqual({ changed: true, app: null });
  });

  it('answers NOT_FOUND for a missing app and BAD_USER_INPUT for a blank reason, writing nothing', async () => {
    const clientId = `missing-${randomUUID()}`;
    await expect(suspend(clientId)).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND', reason: 'APP_NOT_FOUND' },
    });
    const { app } = await developerWithConnectedApp();
    await expect(suspend(app.clientId, { reason: '   ' })).rejects.toThrow();
    await expect(suspend(app.clientId, { reason: 'x'.repeat(501) })).rejects.toThrow();
    await expect(suspend(app.clientId, { developerMessage: 'x'.repeat(1001) })).rejects.toThrow();
    expect(await db.$count(partnerAppSuspensionAudit, eq(partnerAppSuspensionAudit.clientId, app.clientId))).toBe(0);
    expect(await appState(app.clientId)).toEqual({ disabled: false, suspended: false });
  });
});

describe('banning and unbanning a developer', () => {
  it('suspends every app, blocks the console, records the admin, and emails the developer once', async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
    vi.stubEnv('PARTNER_OAUTH_SECRETS', PARTNER_SECRET);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', PARTNER_REGISTRATION_FLAG);
    const { developerId, app } = await developerWithConnectedApp();
    const second: TestClient = await environment.createClient({ owner: app.owner });

    const result = await ban(developerId, { developerMessage: 'Reply to appeal.' });
    expect(result).toMatchObject({
      changed: true,
      developerUserId: developerId,
      ban: { reason: 'Spam apps', bannedByUserId: admin.userId, bannedByName: adminName },
    });
    expect(result.apps.map((listed) => listed.clientId).sort()).toEqual([app.clientId, second.clientId].sort());
    for (const listed of result.apps) {
      expect(listed).toMatchObject({
        disabled: true,
        suspensionReason: 'Spam apps',
        ownerBan: { reason: 'Spam apps' },
      });
    }
    expect(await bearerCheck(app.clientId)).toEqual({ refusal: 'client_disabled' });
    const audits = await db
      .select()
      .from(partnerAppSuspensionAudit)
      .where(eq(partnerAppSuspensionAudit.ownerUserId, developerId));
    expect(audits).toHaveLength(2);
    expect(audits.every((audit) => audit.actorUserId === admin.userId && audit.action === 'suspend')).toBe(true);

    const consoleRefusal = await oauthClientQueries
      .myOAuthClients(undefined, {}, {
        connectionId: randomUUID(),
        isAuthenticated: true,
        userId: developerId,
      } as ConnectionContext)
      .then(
        () => null,
        (error: { extensions?: Record<string, unknown> }) => error.extensions ?? null,
      );
    expect(consoleRefusal).toEqual({ code: 'FORBIDDEN', reason: PARTNER_CONSOLE_DEVELOPER_BANNED });

    expect(sentNotices()).toHaveLength(1);
    const [notice] = sentNotices();
    expect(notice).toMatchObject({ action: 'developer_banned', developerMessage: 'Reply to appeal.' });
    if (notice.action !== 'developer_banned') throw new Error('Expected the ban notice.');
    expect(notice.apps.map((listed) => listed.clientId).sort()).toEqual([app.clientId, second.clientId].sort());
    expect(JSON.stringify(notice)).not.toContain('Spam apps');

    // Banning again sends nothing new.
    expect((await ban(developerId)).changed).toBe(false);
    expect(sentNotices()).toHaveLength(1);
  });

  it('lifts the ban with the admin on record, leaves the apps suspended, and sends no email', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    await ban(developerId);
    sendModerationEmail.mockClear();
    // While the ban is in force, an app cannot come back on its own.
    await expect(unsuspend(app.clientId)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT', reason: 'DEVELOPER_BANNED' },
    });

    const lifted = await unban(developerId);
    expect(lifted).toMatchObject({ changed: true, ban: null, apps: [{ clientId: app.clientId, disabled: true }] });
    expect(lifted.apps[0].ownerBan).toBeNull();
    const [row] = await db.select().from(partnerDeveloperBans).where(eq(partnerDeveloperBans.userId, developerId));
    expect(row).toMatchObject({ bannedBy: admin.userId, liftedBy: admin.userId, liftReason: 'Appeal upheld' });
    expect(
      await db.$count(
        partnerDeveloperBans,
        and(eq(partnerDeveloperBans.userId, developerId), isNull(partnerDeveloperBans.liftedAt)),
      ),
    ).toBe(0);
    expect(await bearerCheck(app.clientId)).toEqual({ refusal: 'client_disabled' });
    expect(sendModerationEmail).not.toHaveBeenCalled();
    expect((await unban(developerId)).changed).toBe(false);
    // Once lifted, the app comes back on its own.
    expect((await unsuspend(app.clientId)).changed).toBe(true);
    expect((await bearerCheck(app.clientId)).principal?.clientId).toBe(app.clientId);
  });

  it('refuses a ban without the partner keyring, writing nothing', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '');
    await expect(ban(developerId)).rejects.toMatchObject({
      extensions: { code: 'SERVICE_UNAVAILABLE', reason: 'KEYRING_UNAVAILABLE' },
    });
    expect(await appState(app.clientId)).toEqual({ disabled: false, suspended: false });
    expect(sendModerationEmail).not.toHaveBeenCalled();
  });

  it("shows a deleted account's ban on a listed account with the same address, and lifts it from that row", async () => {
    const { developerId } = await developerWithConnectedApp();
    const [{ email }] = await db.select({ email: users.email }).from(users).where(eq(users.id, developerId));
    await ban(developerId);
    // The banned developer deletes the account; the ban outlives it.
    await db.delete(users).where(eq(users.id, developerId));
    // A developer with an app whose account now has that address.
    const { developerId: returning, app } = await developerWithConnectedApp();
    await db.update(users).set({ email }).where(eq(users.id, returning));

    const listed = await adminPartnerAppQueries.adminPartnerApps(null, { input: { query: app.clientId } }, admin);
    expect(listed.apps[0].ownerBan).toMatchObject({
      reason: 'Spam apps',
      bannedUserId: developerId,
      bannedByUserId: admin.userId,
      matchedByAddress: true,
    });
    const before = await adminPartnerModerationQueries.adminPartnerAppHistory(null, { clientId: app.clientId }, admin);
    expect(before.map((entry) => entry.action)).toEqual(['DEVELOPER_BANNED']);

    // Unban from the new account's row: the service finds the ban by address.
    const lifted = await unban(returning);
    expect(lifted).toMatchObject({
      changed: true,
      developerUserId: returning,
      ban: null,
      liftedBans: [{ bannedUserId: developerId, matchedByAddress: true, reason: 'Spam apps', bannedByName: adminName }],
      apps: [{ clientId: app.clientId, ownerBan: null }],
    });
    const [row] = await db.select().from(partnerDeveloperBans).where(eq(partnerDeveloperBans.userId, developerId));
    expect(row).toMatchObject({ liftedBy: admin.userId, liftReason: 'Appeal upheld' });
    const after = await adminPartnerModerationQueries.adminPartnerAppHistory(null, { clientId: app.clientId }, admin);
    expect(after.map((entry) => [entry.action, entry.actorUserId])).toEqual([
      ['DEVELOPER_UNBANNED', admin.userId],
      ['DEVELOPER_BANNED', admin.userId],
    ]);
    expect((await unban(returning)).changed).toBe(false);
  });

  it("lifts a deleted account's ban by that account's id, with no apps left to show", async () => {
    const { developerId } = await developerWithConnectedApp();
    await ban(developerId);
    await db.delete(users).where(eq(users.id, developerId));
    await expect(unban(developerId)).resolves.toMatchObject({
      changed: true,
      ban: null,
      apps: [],
      liftedBans: [{ bannedUserId: developerId, matchedByAddress: false, reason: 'Spam apps' }],
    });
  });

  it('answers NOT_FOUND for an account that does not exist', async () => {
    await expect(ban(`missing-${randomUUID()}`)).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND', reason: 'ACCOUNT_NOT_FOUND' },
    });
    await expect(unban(`missing-${randomUUID()}`)).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
  });
});

describe('what the directory shows', () => {
  it('lists the suspending admin and the owner ban, and the history newest first with names', async () => {
    const { developerId, app } = await developerWithConnectedApp();
    await suspend(app.clientId);
    await adminPartnerAppMutations.updatePartnerAppLimits(
      null,
      { input: { clientId: app.clientId, maxActiveConnections: 5, maxNewConnectionsPerDay: 2 } },
      admin,
    );
    await unsuspend(app.clientId);
    await ban(developerId);
    await unban(developerId);

    const listed = await adminPartnerAppQueries.adminPartnerApps(null, { input: { query: app.clientId } }, admin);
    expect(listed.apps[0]).toMatchObject({
      clientId: app.clientId,
      disabled: true,
      suspendedByUserId: admin.userId,
      ownerBan: null,
    });

    const history = await adminPartnerModerationQueries.adminPartnerAppHistory(null, { clientId: app.clientId }, admin);
    expect(history.map((entry) => entry.action)).toEqual([
      'DEVELOPER_UNBANNED',
      'SUSPENDED',
      'DEVELOPER_BANNED',
      'UNSUSPENDED',
      'LIMITS_CHANGED',
      'SUSPENDED',
    ]);
    expect(history.every((entry) => entry.actorUserId === admin.userId && entry.actorName === adminName)).toBe(true);
    expect(history.find((entry) => entry.action === 'LIMITS_CHANGED')).toMatchObject({
      reason: null,
      previousMaxActiveConnections: 25,
      maxActiveConnections: 5,
      maxNewConnectionsPerDay: 2,
    });
    expect(history.find((entry) => entry.action === 'DEVELOPER_UNBANNED')?.reason).toBe('Appeal upheld');
    const [cap] = await db.select().from(partnerAppCapAudit).where(eq(partnerAppCapAudit.clientId, app.clientId));
    expect(cap.performedBy).toBe(admin.userId);
  });
});
