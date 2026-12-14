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
  partnerDeveloperEmailSends,
  partnerDeveloperEmailVouches,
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
import { partnerBanEmailDigest, partnerBanKeyringFromEnvironment } from '../auth/partner/developer-ban';
import {
  confirmPartnerDeveloperEmail,
  hasVerifiedPartnerDeveloperEmail,
  requestPartnerDeveloperEmail,
} from '../auth/partner/developer-email';
import { banPartnerDeveloper, verifyPartnerDeveloperEmail } from '../auth/partner/moderation';
import type { PartnerDatabase } from '../auth/partner/tables';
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
    if (notice.action !== 'developer_banned') {
      throw new Error('Expected the ban notice.');
    }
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

describe("vouching for a developer's email", () => {
  const partnerDatabase = db as unknown as PartnerDatabase;
  /** The keyring the proof email counts sends under, as on the backend. */
  const proofRequest = {
    keyring: [{ version: 1, value: 'partner-oauth-test-secret-never-deployed-0123456789' }],
    clientIp: null,
  };

  /** The address the admin page lists for the account, which its dialog shows and sends back. */
  async function shownEmail(userId: string): Promise<string> {
    const [account] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    return account?.email ?? 'no-account@example.com';
  }

  async function verifyEmail(developerUserId: string, ctx = admin, reason = 'Onboarded in person', email?: string) {
    const input = { developerUserId, reason, email: email ?? (await shownEmail(developerUserId)) };
    return moderation.verifyPartnerDeveloperEmail(null, { input }, ctx);
  }

  /** A developer with a connected app, an address on a domain of its own that mail can reach, and no proof. */
  async function unprovenDeveloper() {
    const { developerId, app } = await developerWithConnectedApp({ verified: false });
    const email = `${developerId}@${developerId}.example.com`;
    await db.update(users).set({ email }).where(eq(users.id, developerId));
    return { developerId, app, email };
  }

  /** Asks for the proof email the way the console does, and returns the link's token. */
  async function requestLink(userId: string): Promise<string> {
    let token = '';
    await requestPartnerDeveloperEmail(
      partnerDatabase,
      userId,
      async (_email, sent) => {
        token = sent;
      },
      proofRequest,
    );
    return token;
  }

  async function proofOf(userId: string) {
    const [proof] = await db.select().from(partnerDeveloperEmails).where(eq(partnerDeveloperEmails.userId, userId));
    return proof ?? null;
  }

  function vouchesFor(userId: string) {
    return db
      .select()
      .from(partnerDeveloperEmailVouches)
      .where(eq(partnerDeveloperEmailVouches.userId, userId))
      .orderBy(partnerDeveloperEmailVouches.id);
  }

  async function listed(clientId: string) {
    const result = await adminPartnerAppQueries.adminPartnerApps(null, { input: { query: clientId } }, admin);
    return result.apps[0];
  }

  it('is for global admins only, and a refused caller writes nothing', async () => {
    const { developerId } = await unprovenDeveloper();
    const scopedAdmin = await createUser('scoped-admin');
    await db.insert(communityRoles).values({ userId: scopedAdmin, role: 'admin', boardType: 'kilter' });
    const ordinary = await createUser('ordinary');
    const signedOut = { isAuthenticated: false, connectionId: randomUUID() } as ConnectionContext;
    const callers: Array<[ConnectionContext, string]> = [
      [signedOut, 'Authentication required to perform this operation'],
      [signedInAt(ordinary, Date.now()), 'Admin role required for this operation'],
      [signedInAt(scopedAdmin, Date.now()), 'Admin role required for this operation'],
    ];
    for (const [context, refusal] of callers) {
      await expect(verifyEmail(developerId, context)).rejects.toThrow(refusal);
    }
    // The service checks the actor's global admin role again, for the command line.
    await expect(
      verifyPartnerDeveloperEmail(db, {
        developerUserId: developerId,
        actorUserId: ordinary,
        reason: 'Onboarded in person',
        email: await shownEmail(developerId),
        apply: true,
      }),
    ).rejects.toMatchObject({ reason: 'actor_not_admin' });
    expect(await proofOf(developerId)).toBeNull();
    expect(await vouchesFor(developerId)).toEqual([]);
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(false);
  });

  it('needs a www sign-in from the last five minutes, as suspend and ban do, since it opens the console', async () => {
    const { developerId } = await unprovenDeveloper();
    const adminId = admin.userId!;
    const refusal = { extensions: { code: 'FORBIDDEN', reason: PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED } };
    const nativeToken = {
      userId: adminId,
      isAuthenticated: true,
      connectionId: randomUUID(),
      transport: 'http',
    } as ConnectionContext;
    const webSocket = createContext({ isAuthenticated: true, userId: adminId });
    const stale = signedInAt(adminId, Date.now() - (PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS + 60) * 1000);
    try {
      for (const context of [nativeToken, webSocket, stale]) {
        await expect(verifyEmail(developerId, context)).rejects.toMatchObject(refusal);
      }
    } finally {
      removeContext(webSocket.connectionId);
    }
    expect(await proofOf(developerId)).toBeNull();
    expect(await vouchesFor(developerId)).toEqual([]);
    await expect(verifyEmail(developerId)).resolves.toMatchObject({ changed: true });
  });

  it('refuses when the address is no longer the one the admin was shown, case included, writing nothing', async () => {
    const { developerId, email } = await unprovenDeveloper();
    const moved = `moved-${developerId}@${developerId}.example.com`;
    await db.update(users).set({ email: moved }).where(eq(users.id, developerId));
    const refusal = { extensions: { code: 'CONFLICT', reason: 'EMAIL_CHANGED' } };
    await expect(verifyEmail(developerId, admin, 'Onboarded in person', email)).rejects.toMatchObject(refusal);
    // The proof matches the address exactly, so a case-only difference is a different address too.
    await expect(verifyEmail(developerId, admin, 'Onboarded in person', moved.toUpperCase())).rejects.toMatchObject(
      refusal,
    );
    expect(await proofOf(developerId)).toBeNull();
    expect(await vouchesFor(developerId)).toEqual([]);
    // The page sends the address it listed; without one the request is malformed.
    await expect(
      moderation.verifyPartnerDeveloperEmail(null, { input: { developerUserId: developerId, reason: 'Known' } }, admin),
    ).rejects.toThrow();
    await expect(verifyEmail(developerId, admin, 'Onboarded in person', moved)).resolves.toMatchObject({
      changed: true,
    });
  });

  it("binds to the account's current email, audits it, sends nothing, and opens the console while registration is paused", async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'developer-registration=false');
    const { developerId, app, email } = await unprovenDeveloper();
    const developer = {
      connectionId: randomUUID(),
      isAuthenticated: true,
      userId: developerId,
    } as ConnectionContext;
    const consoleRefusal = () =>
      oauthClientQueries.myOAuthClients(undefined, {}, developer).then(
        () => null,
        (error: { extensions?: Record<string, unknown> }) => error.extensions ?? null,
      );
    expect(await consoleRefusal()).toEqual({ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' });
    expect((await listed(app.clientId)).ownerEmailVerified).toBe(false);
    const sendsBefore = await db.$count(partnerDeveloperEmailSends);

    const result = await verifyEmail(developerId, admin, '  Onboarded in person at the Sequence call  ');
    expect(result).toMatchObject({ changed: true, developerUserId: developerId });
    expect(result.apps.map((listedApp) => [listedApp.clientId, listedApp.ownerEmailVerified])).toEqual([
      [app.clientId, true],
    ]);

    // The row a confirmed link leaves: this address, verified now, no link.
    const proof = await proofOf(developerId);
    expect(proof).toMatchObject({ email, tokenHash: null, expiresAt: null });
    expect(proof?.verifiedAt).toBeInstanceOf(Date);
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(true);
    expect((await listed(app.clientId)).ownerEmailVerified).toBe(true);

    const audits = await vouchesFor(developerId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: admin.userId,
      reason: 'Onboarded in person at the Sequence call',
      previousProof: 'none',
      emailDigest: partnerBanEmailDigest(email, partnerBanKeyringFromEnvironment() ?? []),
    });
    // The audit outlives the account, so it keeps a digest, never the address.
    expect(JSON.stringify(audits)).not.toContain(email);

    // No email, no send counted, and the paused registration flag did not stop it.
    expect(sendModerationEmail).not.toHaveBeenCalled();
    expect(await db.$count(partnerDeveloperEmailSends)).toBe(sendsBefore);
    expect(await consoleRefusal()).toBeNull();
  });

  it('is voided by a later email change, exactly like a confirmed link', async () => {
    const { developerId, app } = await unprovenDeveloper();
    await verifyEmail(developerId);
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(true);

    await db
      .update(users)
      .set({ email: `moved-${developerId}@${developerId}.example.com` })
      .where(eq(users.id, developerId));
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(false);
    expect((await listed(app.clientId)).ownerEmailVerified).toBe(false);

    // A new vouch binds to the new address, and says what it replaced.
    expect((await verifyEmail(developerId)).changed).toBe(true);
    expect((await vouchesFor(developerId)).map((row) => row.previousProof)).toEqual(['none', 'other_address']);
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(true);
  });

  it('is voided by a change of case alone, since the proof matches the address exactly', async () => {
    const { developerId, app, email } = await unprovenDeveloper();
    await verifyEmail(developerId);
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(true);

    await db.update(users).set({ email: email.toUpperCase() }).where(eq(users.id, developerId));
    expect(await shownEmail(developerId)).toBe(email.toUpperCase());
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(false);
    expect((await listed(app.clientId)).ownerEmailVerified).toBe(false);
  });

  it('does not start the resend minute, so a developer who then changes address can ask for a link at once', async () => {
    const { developerId } = await unprovenDeveloper();
    await verifyEmail(developerId);
    // No email was asked for, so there is no request time to wait from.
    expect((await proofOf(developerId))?.requestedAt).toBeNull();

    await db
      .update(users)
      .set({ email: `moved-${developerId}@${developerId}.example.com` })
      .where(eq(users.id, developerId));
    const notify = vi.fn(async () => undefined);
    expect(await requestPartnerDeveloperEmail(partnerDatabase, developerId, notify, proofRequest)).toBe('sent');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('ends verified for the current address whichever lands first, the vouch or the emailed link, with one audit row at most', async () => {
    // The link first: the vouch finds the address proven and writes nothing.
    const linkFirst = await unprovenDeveloper();
    const confirmedLink = await requestLink(linkFirst.developerId);
    expect(await confirmPartnerDeveloperEmail(partnerDatabase, linkFirst.developerId, confirmedLink)).toBe(true);
    expect((await verifyEmail(linkFirst.developerId)).changed).toBe(false);
    expect(await vouchesFor(linkFirst.developerId)).toEqual([]);

    // The vouch first: the link is voided and confirms nothing; the vouch stands.
    const vouchFirst = await unprovenDeveloper();
    const voidedLink = await requestLink(vouchFirst.developerId);
    expect((await verifyEmail(vouchFirst.developerId)).changed).toBe(true);
    expect(await confirmPartnerDeveloperEmail(partnerDatabase, vouchFirst.developerId, voidedLink)).toBe(false);
    expect(await vouchesFor(vouchFirst.developerId)).toHaveLength(1);

    // Both at once, on separate connections: the proof row's lock lets exactly one of them verify.
    for (let round = 0; round < 5; round += 1) {
      const racing = await unprovenDeveloper();
      const link = await requestLink(racing.developerId);
      const [vouch, confirmed] = await Promise.all([
        verifyEmail(racing.developerId),
        confirmPartnerDeveloperEmail(partnerDatabase, racing.developerId, link),
      ]);
      expect(vouch.changed).toBe(!confirmed);
      expect(await vouchesFor(racing.developerId)).toHaveLength(vouch.changed ? 1 : 0);
      expect(await proofOf(racing.developerId)).toMatchObject({
        email: racing.email,
        tokenHash: null,
        expiresAt: null,
      });
      expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, racing.developerId)).toBe(true);
    }

    for (const { developerId, email } of [linkFirst, vouchFirst]) {
      expect(await proofOf(developerId)).toMatchObject({ email, tokenHash: null, expiresAt: null });
      expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(true);
    }
  });

  it('does nothing, and audits nothing, when the current email is verified already', async () => {
    const { developerId } = await unprovenDeveloper();
    await verifyEmail(developerId);
    const proof = await proofOf(developerId);
    const again = await verifyEmail(developerId, admin, 'Clicked twice');
    expect(again).toMatchObject({ changed: false, developerUserId: developerId });
    expect(await proofOf(developerId)).toEqual(proof);
    expect(await vouchesFor(developerId)).toHaveLength(1);

    // A proof the developer made by the emailed link counts as verified too.
    const selfProven = await unprovenDeveloper();
    const token = await requestLink(selfProven.developerId);
    expect(await confirmPartnerDeveloperEmail(partnerDatabase, selfProven.developerId, token)).toBe(true);
    expect((await verifyEmail(selfProven.developerId)).changed).toBe(false);
    expect(await vouchesFor(selfProven.developerId)).toEqual([]);
  });

  it('voids a link still outstanding, so it can never confirm an address it was not sent to', async () => {
    const { developerId, email } = await unprovenDeveloper();
    const oldAddress = `old-${developerId}@${developerId}.example.com`;
    await db.update(users).set({ email: oldAddress }).where(eq(users.id, developerId));
    const linkToOldAddress = await requestLink(developerId);
    const requested = await proofOf(developerId);
    expect(requested?.tokenHash).not.toBeNull();
    await db.update(users).set({ email }).where(eq(users.id, developerId));

    // Within the resend minute, which would refuse another email: the vouch is not held to it,
    // and keeps the time the last email was asked for.
    await expect(verifyEmail(developerId)).resolves.toMatchObject({ changed: true });
    expect(await proofOf(developerId)).toMatchObject({
      email,
      tokenHash: null,
      expiresAt: null,
      requestedAt: requested?.requestedAt,
    });
    expect((await vouchesFor(developerId))[0].previousProof).toBe('other_address');
    expect(await confirmPartnerDeveloperEmail(partnerDatabase, developerId, linkToOldAddress)).toBe(false);

    // Back on the old address the vouch no longer applies, and the old link still confirms nothing.
    await db.update(users).set({ email: oldAddress }).where(eq(users.id, developerId));
    expect(await confirmPartnerDeveloperEmail(partnerDatabase, developerId, linkToOldAddress)).toBe(false);
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, developerId)).toBe(false);

    // A link to the current address is voided too, and a later request sends nothing.
    const pending = await unprovenDeveloper();
    const linkToCurrent = await requestLink(pending.developerId);
    await verifyEmail(pending.developerId);
    expect((await vouchesFor(pending.developerId))[0].previousProof).toBe('requested');
    expect((await proofOf(pending.developerId))?.tokenHash).toBeNull();
    expect(await confirmPartnerDeveloperEmail(partnerDatabase, pending.developerId, linkToCurrent)).toBe(false);
    const notify = vi.fn(async () => undefined);
    expect(await requestPartnerDeveloperEmail(partnerDatabase, pending.developerId, notify, proofRequest)).toBe(
      'already_verified',
    );
    expect(notify).not.toHaveBeenCalled();
  });

  it('refuses a banned developer, by account or by a carried-over address ban, writing nothing', async () => {
    const { developerId } = await unprovenDeveloper();
    await ban(developerId);
    const refusal = { extensions: { code: 'CONFLICT', reason: 'DEVELOPER_BANNED' } };
    await expect(verifyEmail(developerId)).rejects.toMatchObject(refusal);
    expect(await proofOf(developerId)).toBeNull();
    expect(await vouchesFor(developerId)).toEqual([]);

    // The banned developer deletes the account and signs up again with the same address.
    const [{ email }] = await db.select({ email: users.email }).from(users).where(eq(users.id, developerId));
    await db.delete(users).where(eq(users.id, developerId));
    const returning = await unprovenDeveloper();
    await db.update(users).set({ email }).where(eq(users.id, returning.developerId));
    await expect(verifyEmail(returning.developerId)).rejects.toMatchObject(refusal);
    expect(await hasVerifiedPartnerDeveloperEmail(partnerDatabase, returning.developerId)).toBe(false);

    // Once lifted, the vouch goes through.
    await unban(returning.developerId);
    await expect(verifyEmail(returning.developerId)).resolves.toMatchObject({ changed: true });
  });

  it('refuses an address mail cannot reach, a missing account, a blank reason and a missing keyring', async () => {
    const { developerId } = await developerWithConnectedApp({ verified: false });
    await expect(verifyEmail(developerId)).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT', reason: 'EMAIL_UNDELIVERABLE' },
    });
    await expect(verifyEmail(`missing-${randomUUID()}`)).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND', reason: 'ACCOUNT_NOT_FOUND' },
    });
    const { developerId: reachable } = await unprovenDeveloper();
    await expect(verifyEmail(reachable, admin, '   ')).rejects.toThrow();
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '');
    await expect(verifyEmail(reachable)).rejects.toMatchObject({
      extensions: { code: 'SERVICE_UNAVAILABLE', reason: 'KEYRING_UNAVAILABLE' },
    });
    for (const userId of [developerId, reachable]) {
      expect(await proofOf(userId)).toBeNull();
      expect(await vouchesFor(userId)).toEqual([]);
    }
  });

  it("shows the vouch in the developer's app history", async () => {
    const { developerId, app } = await unprovenDeveloper();
    await verifyEmail(developerId);
    const history = await adminPartnerModerationQueries.adminPartnerAppHistory(null, { clientId: app.clientId }, admin);
    expect(history).toMatchObject([
      {
        action: 'DEVELOPER_EMAIL_VERIFIED',
        actorUserId: admin.userId,
        actorName: adminName,
        reason: 'Onboarded in person',
      },
    ]);
  });
});
