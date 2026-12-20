import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import {
  oauthAppPolicy,
  oauthClient,
  partnerAppSuspensionAudit,
  partnerDeveloperBans,
  partnerDeveloperEmails,
  partnerDeveloperEmailVouches,
  users,
} from '@boardsesh/db/schema/auth';
import { partnerAppCapAudit } from '@boardsesh/db/schema/app';
import { PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS } from '@boardsesh/auth-protocol/auth-time';
import { PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED } from '@boardsesh/auth-protocol/partner-oauth';
import type {
  AdminPartnerAppHistoryEntry,
  AdminPartnerAppModerationResult,
  AdminPartnerDeveloperBan,
  AdminPartnerDeveloperEmailResult,
  AdminPartnerDeveloperModerationResult,
  ConnectionContext,
} from '@boardsesh/shared-schema';
import { partnerBanEmailDigestCandidates, partnerBanKeyringFromEnvironment } from '../../../auth/partner/developer-ban';
import { requireRecentSignIn } from '../../../auth/partner/developer-change';
import { PartnerRegistrationError } from '../../../auth/partner/registration-rules';
import {
  banPartnerDeveloper,
  PARTNER_MODERATION_REASON_MAX_LENGTH,
  PartnerModerationError,
  suspendPartnerApp,
  unbanPartnerDeveloper,
  unsuspendPartnerApp,
  verifyPartnerDeveloperEmail,
  type PartnerAppAdminReport,
  type PartnerLiftedBan,
  type PartnerModerationRefusal,
} from '../../../auth/partner/moderation';
import { db } from '../../../db/client';
import {
  PARTNER_DEVELOPER_MESSAGE_MAX_LENGTH,
  sendPartnerModerationEmail,
  type PartnerModerationNotice,
} from '../../../email/partner-app-emails';
import { logger } from '../../../utils/logger';
import { getPostgresErrorCode } from '../../../utils/postgres-errors';
import { RateLimitError } from '../../../utils/rate-limiter';
import { checkRateLimitRedis } from '../../../utils/redis-rate-limiter';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { requireAdmin } from '../social/roles';
import { readBansInForce, readDirectoryApps } from './admin-partner-apps';

/**
 * The global-admin moderation operations behind the admin partner apps page:
 * suspend and unsuspend one app, ban and unban one developer, mark one
 * developer's email as verified, and an app's moderation history. Each mutation is the same service function the admin
 * command line runs (`auth/partner/moderation.ts`), with `apply` always on and
 * the signed-in admin as the actor, so the page and the command line can never
 * disagree on what a suspension or a ban does.
 *
 * Access is the cap mutation's: `requireAdmin` with no board, so only a global
 * admin, and a per-operation rate limit. The service checks the actor's global
 * admin role again inside its transaction. Suspend and ban, which take something
 * away, and verify email, which grants an account the developer console, also
 * need the admin's own www sign-in from the last five minutes
 * (`requireRecentSignIn`, the developer console's rule for redirect, secret and
 * delete changes), so a native app token or a WebSocket call cannot make them.
 * Unsuspend and unban do not.
 *
 * Suspend, unsuspend and a new ban email the developer once committed, at a
 * verified address only, at most five an hour per developer, and never wait for
 * the mail server: a failed or skipped email is logged and the moderation stands.
 */

const HISTORY_LIMIT = 50;
/** Moderation emails one developer may get in an hour; past it they are skipped, not queued. */
const EMAILS_PER_DEVELOPER_PER_HOUR = 5;
const EMAIL_WINDOW_MS = 60 * 60 * 1000;

type SignInDatabase = Parameters<typeof requireRecentSignIn>[0];

/**
 * The acting admin signed in at www within `PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS`,
 * after their last password change. The refusal is the console's sign-in-again
 * error, so the page reuses its dialog.
 */
async function requireAdminRecentSignIn(ctx: ConnectionContext, adminUserId: string): Promise<void> {
  try {
    // One FOR SHARE read of the admin's row and password time; plain SQL on the GraphQL pool.
    await requireRecentSignIn(db as unknown as SignInDatabase, adminUserId, ctx.webSignIn);
  } catch (error) {
    if (error instanceof PartnerRegistrationError) {
      throw new GraphQLError(error.message, {
        extensions: {
          code: 'FORBIDDEN',
          reason: PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED,
          maxAgeSeconds: PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS,
        },
      });
    }
    throw error;
  }
}

const clientIdField = z.string().trim().min(1).max(200);
const developerIdField = z.string().trim().min(1).max(200);
const reasonField = z.string().trim().min(1).max(PARTNER_MODERATION_REASON_MAX_LENGTH);
const developerMessageField = z
  .string()
  .trim()
  .max(PARTNER_DEVELOPER_MESSAGE_MAX_LENGTH)
  .nullish()
  .transform((message) => message || null);

export const SuspendPartnerAppInputSchema = z.object({
  clientId: clientIdField,
  reason: reasonField,
  developerMessage: developerMessageField,
});
export const UnsuspendPartnerAppInputSchema = SuspendPartnerAppInputSchema;
export const BanPartnerDeveloperInputSchema = z.object({
  developerUserId: developerIdField,
  reason: reasonField,
  developerMessage: developerMessageField,
});
export const UnbanPartnerDeveloperInputSchema = z.object({
  developerUserId: developerIdField,
  reason: reasonField,
});
export const VerifyPartnerDeveloperEmailInputSchema = UnbanPartnerDeveloperInputSchema.extend({
  // Compared exactly with the account's address, so it is not trimmed or folded.
  email: z.string().min(1).max(320),
});

const REFUSAL_CODES: Record<PartnerModerationRefusal, string> = {
  invalid_input: 'BAD_USER_INPUT',
  app_not_found: 'NOT_FOUND',
  account_not_found: 'NOT_FOUND',
  // `requireAdmin` already let the caller in, so this means the role went away between the two reads.
  actor_not_admin: 'FORBIDDEN',
  // Unsuspend or verify email while the developer is banned: the page asks for the unban first.
  developer_banned: 'CONFLICT',
  // Verify email for an address no email could reach (a confirmed link needs one too).
  email_undeliverable: 'BAD_USER_INPUT',
  // Verify email after the account's address changed under the admin's page: reload and check again.
  email_changed: 'CONFLICT',
  // A ban and a verified email keep an address digest keyed by PARTNER_OAUTH_SECRETS; without it neither can happen.
  keyring_unavailable: 'SERVICE_UNAVAILABLE',
  // Global admins (the acting admin included) cannot be banned: their apps are Boardsesh's own.
  target_is_admin: 'FORBIDDEN',
};

/** `lock_not_available` and `query_canceled`: the service's 5 s lock and 30 s statement timeouts. */
const BUSY_CODES = new Set(['55P03', '57014']);

/** A refusal keeps its message, which is safe to show an admin; a timeout is a retry. */
async function moderate<Report>(work: () => Promise<Report>): Promise<Report> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof PartnerModerationError) {
      throw new GraphQLError(error.message, {
        extensions: { code: REFUSAL_CODES[error.reason], reason: error.reason.toUpperCase() },
      });
    }
    if (BUSY_CODES.has(getPostgresErrorCode(error) ?? '')) {
      throw new GraphQLError('The database is busy. Try again in a moment.', {
        extensions: { code: 'SERVICE_UNAVAILABLE' },
      });
    }
    throw error;
  }
}

function adminId(ctx: ConnectionContext): string {
  if (!ctx.userId) {
    throw new GraphQLError('Sign in first.', { extensions: { code: 'UNAUTHENTICATED' } });
  }
  return ctx.userId;
}

/**
 * The developer's address when it is proven: the account's `email_verified`, or
 * a developer email proof for the same address, the rule the console's own
 * change emails follow. An unproven address may not be theirs.
 */
async function verifiedDeveloperAddress(developerUserId: string): Promise<string | null> {
  const [developer] = await db
    .select({
      email: users.email,
      emailVerified: users.emailVerified,
      provenAt: partnerDeveloperEmails.verifiedAt,
    })
    .from(users)
    .leftJoin(
      partnerDeveloperEmails,
      and(eq(partnerDeveloperEmails.userId, users.id), eq(partnerDeveloperEmails.email, users.email)),
    )
    .where(eq(users.id, developerUserId));
  if (!developer) {
    return null;
  }
  return developer.emailVerified !== null || developer.provenAt !== null ? developer.email : null;
}

type NoticeBody = DistributiveOmit<PartnerModerationNotice, 'developerEmail'>;
type DistributiveOmit<Union, Key extends PropertyKey> = Union extends unknown ? Omit<Union, Key> : never;

/**
 * At most `EMAILS_PER_DEVELOPER_PER_HOUR` per developer, across every admin and
 * replica (Redis, with the in-memory limiter when Redis is down), so a run of
 * suspend and unsuspend cannot flood one inbox. False means skip this one.
 */
async function withinEmailCap(developerUserId: string): Promise<boolean> {
  try {
    await checkRateLimitRedis(
      `partner-moderation-email:${developerUserId}`,
      'moderation-email',
      EMAILS_PER_DEVELOPER_PER_HOUR,
      EMAIL_WINDOW_MS,
      { fixedWindowFallback: true },
    );
    return true;
  } catch (error) {
    if (error instanceof RateLimitError) {
      return false;
    }
    throw error;
  }
}

/**
 * After commit. The address read and the cap are awaited, the send is not;
 * none of them can fail the request, because the moderation has already
 * happened. Logs name the action, never an address.
 */
async function notifyDeveloper(developerUserId: string | null, notice: NoticeBody): Promise<void> {
  if (!developerUserId) {
    return;
  }
  try {
    const developerEmail = await verifiedDeveloperAddress(developerUserId);
    if (!developerEmail) {
      logger.warn('[PartnerApps] No moderation email: the developer email is not verified', {
        action: notice.action,
      });
      return;
    }
    if (!(await withinEmailCap(developerUserId))) {
      logger.warn('[PartnerApps] No moderation email: this developer had the hourly maximum already', {
        action: notice.action,
        limit: EMAILS_PER_DEVELOPER_PER_HOUR,
      });
      return;
    }
    void sendPartnerModerationEmail({ ...notice, developerEmail }).catch((error: unknown) => {
      logger.warn('[PartnerApps] The moderation email could not be sent', {
        action: notice.action,
        errorName: error instanceof Error ? error.name : 'unknown',
      });
    });
  } catch (error) {
    logger.warn('[PartnerApps] The moderation email could not be prepared', {
      action: notice.action,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  }
}

function wasSuspended(report: PartnerAppAdminReport): boolean {
  return report.before.disabled || report.before.suspendedAt !== null;
}

async function appResult(report: PartnerAppAdminReport): Promise<AdminPartnerAppModerationResult> {
  const [app] = await readDirectoryApps(db, eq(oauthAppPolicy.clientId, report.clientId));
  return { changed: report.applied, app: app ?? null };
}

/** The account's current address, or null once it was deleted (a ban outlives the account). */
async function currentAddress(userId: string): Promise<string | null> {
  const [account] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  return account?.email ?? null;
}

/** The bans an unban lifted, with the names of the admins who made them. */
async function presentLiftedBans(liftedBans: readonly PartnerLiftedBan[]): Promise<AdminPartnerDeveloperBan[]> {
  if (liftedBans.length === 0) {
    return [];
  }
  const adminIds = [...new Set(liftedBans.map((ban) => ban.bannedBy))];
  const admins = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, adminIds));
  const names = new Map(admins.map((admin) => [admin.id, admin.name]));
  return liftedBans.map((ban) => ({
    reason: ban.reason,
    bannedAt: ban.bannedAt,
    bannedByUserId: ban.bannedBy,
    bannedByName: names.get(ban.bannedBy) ?? null,
    bannedUserId: ban.userId,
    matchedByAddress: ban.matchedBy === 'address',
  }));
}

/**
 * The developer's apps and the ban in force on them after a ban or unban, read
 * the way the listing reads them: by account, or by the account's address.
 * An unban by a deleted account's id has no apps and no address.
 */
async function developerResult(
  developerUserId: string,
  changed: boolean,
  liftedBans: readonly PartnerLiftedBan[] = [],
): Promise<AdminPartnerDeveloperModerationResult> {
  const [apps, bans, lifted] = await Promise.all([
    readDirectoryApps(db, or(eq(oauthAppPolicy.ownerUserId, developerUserId), eq(oauthClient.userId, developerUserId))),
    currentAddress(developerUserId).then((email) => readBansInForce(db, [{ userId: developerUserId, email }])),
    presentLiftedBans(liftedBans),
  ]);
  return { changed, developerUserId, ban: bans.get(developerUserId) ?? null, liftedBans: lifted, apps };
}

/** The app's owner: its policy row's, else the registration's. */
async function appOwner(clientId: string): Promise<string | null> {
  const [found] = await db
    .select({ policyOwner: oauthAppPolicy.ownerUserId, registrant: oauthClient.userId })
    .from(oauthClient)
    .leftJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClient.clientId))
    .where(eq(oauthClient.clientId, clientId));
  if (found) {
    return found.policyOwner ?? found.registrant ?? null;
  }
  // A deleted app keeps its audit rows; its owner is on them.
  const [audited] = await db
    .select({ ownerUserId: partnerAppSuspensionAudit.ownerUserId })
    .from(partnerAppSuspensionAudit)
    .where(eq(partnerAppSuspensionAudit.clientId, clientId))
    .orderBy(desc(partnerAppSuspensionAudit.createdAt))
    .limit(1);
  return audited?.ownerUserId ?? null;
}

type HistoryEntry = Omit<AdminPartnerAppHistoryEntry, 'actorName' | 'createdAt'> & { createdAt: Date };

function historyEntry(
  entry: Partial<HistoryEntry> & Pick<HistoryEntry, 'id' | 'action' | 'actorUserId' | 'createdAt'>,
) {
  return {
    reason: null,
    previousMaxActiveConnections: null,
    previousMaxNewConnectionsPerDay: null,
    maxActiveConnections: null,
    maxNewConnectionsPerDay: null,
    ...entry,
  } satisfies HistoryEntry;
}

/** The admin-verified emails of the owner's account, newest first. */
function ownerEmailVouches(ownerUserId: string) {
  return db
    .select()
    .from(partnerDeveloperEmailVouches)
    .where(eq(partnerDeveloperEmailVouches.userId, ownerUserId))
    .orderBy(desc(partnerDeveloperEmailVouches.createdAt), desc(partnerDeveloperEmailVouches.id))
    .limit(HISTORY_LIMIT);
}

/**
 * The owner's bans, lifted ones included: those made against the account and,
 * like the console's ban check, those whose address digest matches its current
 * address (a deleted account's ban that carried over to this one).
 */
async function ownerBans(ownerUserId: string) {
  const email = await currentAddress(ownerUserId);
  const keyring = partnerBanKeyringFromEnvironment();
  const digests = email && keyring && keyring.length > 0 ? partnerBanEmailDigestCandidates(email, keyring) : [];
  return db
    .select()
    .from(partnerDeveloperBans)
    .where(
      digests.length > 0
        ? or(eq(partnerDeveloperBans.userId, ownerUserId), inArray(partnerDeveloperBans.emailDigest, digests))
        : eq(partnerDeveloperBans.userId, ownerUserId),
    )
    .orderBy(desc(partnerDeveloperBans.bannedAt), desc(partnerDeveloperBans.id))
    .limit(HISTORY_LIMIT);
}

async function readAppHistory(clientId: string): Promise<AdminPartnerAppHistoryEntry[]> {
  const ownerUserId = await appOwner(clientId);
  const [suspensions, limitChanges, bans, vouches] = await Promise.all([
    db
      .select()
      .from(partnerAppSuspensionAudit)
      .where(eq(partnerAppSuspensionAudit.clientId, clientId))
      .orderBy(desc(partnerAppSuspensionAudit.createdAt), desc(partnerAppSuspensionAudit.id))
      .limit(HISTORY_LIMIT),
    db
      .select()
      .from(partnerAppCapAudit)
      .where(eq(partnerAppCapAudit.clientId, clientId))
      .orderBy(desc(partnerAppCapAudit.createdAt), desc(partnerAppCapAudit.id))
      .limit(HISTORY_LIMIT),
    ownerUserId ? ownerBans(ownerUserId) : Promise.resolve([]),
    ownerUserId ? ownerEmailVouches(ownerUserId) : Promise.resolve([]),
  ]);

  const entries: HistoryEntry[] = [
    ...suspensions.map((row) =>
      historyEntry({
        id: `suspension:${row.id}`,
        action: row.action === 'suspend' ? 'SUSPENDED' : 'UNSUSPENDED',
        actorUserId: row.actorUserId,
        reason: row.reason,
        createdAt: row.createdAt,
      }),
    ),
    ...limitChanges.map((row) =>
      historyEntry({
        id: `limits:${row.id}`,
        action: 'LIMITS_CHANGED',
        actorUserId: row.performedBy,
        createdAt: row.createdAt,
        previousMaxActiveConnections: row.previousMaxActiveConnections,
        previousMaxNewConnectionsPerDay: row.previousMaxNewConnectionsPerDay,
        maxActiveConnections: row.maxActiveConnections,
        maxNewConnectionsPerDay: row.maxNewConnectionsPerDay,
      }),
    ),
    ...bans.flatMap((row) => [
      historyEntry({
        id: `ban:${row.id}`,
        action: 'DEVELOPER_BANNED',
        actorUserId: row.bannedBy,
        reason: row.reason,
        createdAt: row.bannedAt,
      }),
      ...(row.liftedAt && row.liftedBy
        ? [
            historyEntry({
              id: `unban:${row.id}`,
              action: 'DEVELOPER_UNBANNED',
              actorUserId: row.liftedBy,
              reason: row.liftReason,
              createdAt: row.liftedAt,
            }),
          ]
        : []),
    ]),
    ...vouches.map((row) =>
      historyEntry({
        id: `email:${row.id}`,
        action: 'DEVELOPER_EMAIL_VERIFIED',
        actorUserId: row.actorUserId,
        reason: row.reason,
        createdAt: row.createdAt,
      }),
    ),
  ];
  const newest = entries
    .sort((first, second) => second.createdAt.getTime() - first.createdAt.getTime())
    .slice(0, HISTORY_LIMIT);

  const actorIds = [...new Set(newest.map((entry) => entry.actorUserId))];
  const actors =
    actorIds.length === 0
      ? []
      : await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, actorIds));
  const actorNames = new Map(actors.map((actor) => [actor.id, actor.name]));
  return newest.map((entry) => ({
    ...entry,
    actorName: actorNames.get(entry.actorUserId) ?? null,
    createdAt: entry.createdAt.toISOString(),
  }));
}

export const adminPartnerModerationQueries = {
  adminPartnerAppHistory: async (
    _: unknown,
    { clientId }: { clientId: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerAppHistoryEntry[]> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'adminPartnerAppHistory');
    return readAppHistory(validateInput(clientIdField, clientId, 'clientId'));
  },
};

export const adminPartnerModerationMutations = {
  suspendPartnerApp: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerAppModerationResult> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 20, 'suspendPartnerApp');
    const { clientId, reason, developerMessage } = validateInput(SuspendPartnerAppInputSchema, input, 'input');
    await requireAdminRecentSignIn(ctx, adminId(ctx));
    const report = await moderate(() =>
      suspendPartnerApp(db, { clientId, actorUserId: adminId(ctx), reason, apply: true }),
    );
    // A new reason on an app that was suspended already is not news to the developer.
    if (report.applied && !wasSuspended(report)) {
      await notifyDeveloper(report.ownerUserId, {
        action: 'app_suspended',
        appName: report.name || report.clientId,
        clientId: report.clientId,
        at: new Date(),
        developerMessage,
      });
    }
    return appResult(report);
  },

  unsuspendPartnerApp: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerAppModerationResult> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 20, 'unsuspendPartnerApp');
    const { clientId, reason, developerMessage } = validateInput(UnsuspendPartnerAppInputSchema, input, 'input');
    const report = await moderate(() =>
      unsuspendPartnerApp(db, { clientId, actorUserId: adminId(ctx), reason, apply: true }),
    );
    if (report.applied) {
      await notifyDeveloper(report.ownerUserId, {
        action: 'app_unsuspended',
        appName: report.name || report.clientId,
        clientId: report.clientId,
        at: new Date(),
        developerMessage,
      });
    }
    return appResult(report);
  },

  banPartnerDeveloper: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerDeveloperModerationResult> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 10, 'banPartnerDeveloper');
    const { developerUserId, reason, developerMessage } = validateInput(BanPartnerDeveloperInputSchema, input, 'input');
    await requireAdminRecentSignIn(ctx, adminId(ctx));
    const report = await moderate(() =>
      banPartnerDeveloper(db, { developerUserId, actorUserId: adminId(ctx), reason, apply: true }),
    );
    // Only a new ban: banning a banned account again only re-suspends apps let back in since.
    if (report.applied && report.before === null) {
      await notifyDeveloper(developerUserId, {
        action: 'developer_banned',
        apps: report.apps.map((app) => ({ name: app.name || app.clientId, clientId: app.clientId })),
        at: new Date(),
        developerMessage,
      });
    }
    return developerResult(developerUserId, report.applied);
  },

  unbanPartnerDeveloper: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerDeveloperModerationResult> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 10, 'unbanPartnerDeveloper');
    const { developerUserId, reason } = validateInput(UnbanPartnerDeveloperInputSchema, input, 'input');
    // The id may be a deleted account's (its ban outlives it) or a new account's
    // whose address matches a ban in force; the service lifts every such ban.
    const report = await moderate(() =>
      unbanPartnerDeveloper(db, { developerUserId, actorUserId: adminId(ctx), reason, apply: true }),
    );
    return developerResult(developerUserId, report.applied, report.liftedBans);
  },

  verifyPartnerDeveloperEmail: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerDeveloperEmailResult> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 10, 'verifyPartnerDeveloperEmail');
    const { developerUserId, reason, email } = validateInput(VerifyPartnerDeveloperEmailInputSchema, input, 'input');
    await requireAdminRecentSignIn(ctx, adminId(ctx));
    // No email: the developer asked the owner for this, and the console shows it at once.
    const report = await moderate(() =>
      verifyPartnerDeveloperEmail(db, { developerUserId, actorUserId: adminId(ctx), reason, email, apply: true }),
    );
    const apps = await readDirectoryApps(
      db,
      or(eq(oauthAppPolicy.ownerUserId, developerUserId), eq(oauthClient.userId, developerUserId)),
    );
    return { changed: report.applied, developerUserId, apps };
  },
};
