import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { rolesGrantAdmin } from '@boardsesh/community-roles';
import { communityRoles } from '@boardsesh/db/schema';
import {
  oauthAppPolicy,
  oauthClient,
  oauthConnections,
  partnerAppSuspensionAudit,
  partnerDeveloperBans,
  partnerDeveloperEmailVouches,
  users,
  type PartnerDeveloperEmailPreviousProof,
} from '@boardsesh/db/schema/auth';
import type { Database } from '../../db/client';
import { deliverableEmailSchema } from '../../email/email-service';
import type { PartnerSecret } from './configuration';
import {
  isPartnerDeveloperBanned,
  partnerBanEmailDigest,
  partnerBanEmailDigestCandidates,
  partnerBanKeyringFromEnvironment,
} from './developer-ban';
import { lockDeveloper } from './developer-change';
import { vouchPartnerDeveloperEmail } from './developer-email';

/**
 * Partner moderation: suspend and unsuspend one app, ban and unban one
 * developer, and mark one developer's email as verified
 * (docs/integrations/integration-platform.md, "Pausing registration and
 * banning a developer"). The admin command line
 * (`scripts/partner-app-admin.ts`) and the admin page's GraphQL operations
 * (`graphql/resolvers/oauth-clients/admin-partner-moderation.ts`) both call
 * these, so the two cannot disagree on what a suspension or a ban does.
 *
 * Every function acts on exactly one id, takes the acting admin's own user id
 * (an account with the global admin role) and a reason, and writes nothing
 * unless `apply` is true: without it the transaction is read-only and the
 * report says what `apply` would do. Each runs in one READ COMMITTED
 * transaction with a 5 s lock timeout and a 30 s statement timeout. Anything
 * that changes a developer's apps or ban takes that developer's registration
 * lock first, the lock every console change takes, so a ban, an unsuspend and
 * a registration never interleave.
 */

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type PartnerModerationDatabase = Pick<Database, 'transaction'>;

/** Reasons are shown to the developer (a suspended app's card) and kept in the audit, so they stay short. */
export const PARTNER_MODERATION_REASON_MAX_LENGTH = 500;
const MAX_ID_LENGTH = 128;
const LOCK_TIMEOUT = '5s';
const STATEMENT_TIMEOUT = '30s';

export type PartnerModerationRefusal =
  | 'invalid_input'
  | 'app_not_found'
  | 'account_not_found'
  /** The actor exists but does not hold the global admin role. */
  | 'actor_not_admin'
  /**
   * Unsuspend refused: a ban is in force on the app's owner. Verify email
   * refused: a ban is in force on the account. Lift the ban first.
   */
  | 'developer_banned'
  /** Verify email refused: the account's address is not one an email could reach. */
  | 'email_undeliverable'
  /** Verify email refused: the account's address is no longer the one the admin checked. */
  | 'email_changed'
  /** A ban and a verified email need `PARTNER_OAUTH_SECRETS` to record the account's address digest. */
  | 'keyring_unavailable'
  /** Ban refused: the account holds the global admin role (the acting admin included). */
  | 'target_is_admin';

/** A refusal whose message is safe to show the admin. Nothing was written. */
export class PartnerModerationError extends Error {
  constructor(
    readonly reason: PartnerModerationRefusal,
    message: string,
  ) {
    super(message);
    this.name = 'PartnerModerationError';
  }
}

function requireId(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH || /\s/.test(value)) {
    throw new PartnerModerationError('invalid_input', `${label} must be one id of 1 to ${MAX_ID_LENGTH} characters.`);
  }
  return value;
}

/** Trimmed, 1 to 500 characters. */
export function partnerModerationReason(raw: string): string {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (reason.length === 0 || reason.length > PARTNER_MODERATION_REASON_MAX_LENGTH) {
    throw new PartnerModerationError(
      'invalid_input',
      `The reason must be 1 to ${PARTNER_MODERATION_REASON_MAX_LENGTH} characters.`,
    );
  }
  return reason;
}

/** READ COMMITTED always, and read-only unless `apply`, so a dry run cannot write. */
export function inPartnerAdminTransaction<Result>(
  database: PartnerModerationDatabase,
  apply: boolean,
  work: (transaction: Transaction) => Promise<Result>,
): Promise<Result> {
  return database.transaction(
    async (transaction) => {
      await transaction.execute(
        sql`select set_config('lock_timeout', ${LOCK_TIMEOUT}, true),
                   set_config('statement_timeout', ${STATEMENT_TIMEOUT}, true)`,
      );
      return work(transaction);
    },
    { isolationLevel: 'read committed', accessMode: apply ? 'read write' : 'read only' },
  );
}

async function requireAccount(transaction: Transaction, userId: string, label: string): Promise<void> {
  const [account] = await transaction.select({ id: users.id }).from(users).where(eq(users.id, userId));
  if (!account) {
    throw new PartnerModerationError('account_not_found', `No account has ${label} ${userId}.`);
  }
}

/**
 * The actor must be an account with the global admin role, the predicate
 * `requireAdmin` and registration's branding exception use. Board-scoped admins
 * and community leaders do not qualify.
 */
async function requireAdminActor(transaction: Transaction, actorUserId: string): Promise<void> {
  await requireAccount(transaction, actorUserId, 'actor id');
  if (!(await isGlobalAdmin(transaction, actorUserId))) {
    throw new PartnerModerationError('actor_not_admin', `Account ${actorUserId} is not a Boardsesh admin.`);
  }
}

async function isGlobalAdmin(transaction: Transaction, userId: string): Promise<boolean> {
  const roles = await transaction
    .select({ role: communityRoles.role, boardType: communityRoles.boardType })
    .from(communityRoles)
    .where(eq(communityRoles.userId, userId));
  return rolesGrantAdmin(roles);
}

/** The ban in force on one account by its id, if any. */
async function banInForceFor(transaction: Transaction, userId: string) {
  const [ban] = await transaction
    .select({ id: partnerDeveloperBans.id })
    .from(partnerDeveloperBans)
    .where(and(eq(partnerDeveloperBans.userId, userId), isNull(partnerDeveloperBans.liftedAt)));
  return ban ?? null;
}

export interface PartnerAppState {
  disabled: boolean;
  suspendedAt: string | null;
  suspensionReason: string | null;
}

export interface PartnerAppAdminReport {
  command: 'suspend' | 'unsuspend';
  applied: boolean;
  clientId: string;
  name: string | null;
  ownerUserId: string | null;
  actorUserId: string;
  liveConnections: number;
  before: PartnerAppState;
  /** The state after `apply`, or the state `apply` would leave. */
  after: PartnerAppState;
  /** False when the app was already in the requested state, so nothing would change. */
  changes: boolean;
}

type AppRow = typeof oauthClient.$inferSelect;
type PolicyRow = typeof oauthAppPolicy.$inferSelect;

function appState(app: Pick<AppRow, 'disabled'>, policy: PolicyRow | null): PartnerAppState {
  return {
    disabled: app.disabled === true,
    suspendedAt: policy?.suspendedAt?.toISOString() ?? null,
    suspensionReason: policy?.suspensionReason ?? null,
  };
}

/** One app, its policy row and its live connections. A missing app is a refusal. */
export async function readPartnerApp(transaction: Transaction, clientId: string) {
  const [found] = await transaction
    .select({ app: oauthClient, policy: oauthAppPolicy })
    .from(oauthClient)
    .leftJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClient.clientId))
    .where(eq(oauthClient.clientId, clientId));
  if (!found) {
    throw new PartnerModerationError('app_not_found', `No app has client id ${clientId}.`);
  }
  const liveConnections = await transaction.$count(
    oauthConnections,
    and(eq(oauthConnections.clientId, clientId), isNull(oauthConnections.revokedAt)),
  );
  return { ...found, liveConnections, state: appState(found.app, found.policy) };
}

/**
 * The suspension itself, shared by `suspendPartnerApp` and a ban. `disabled` is
 * what stops the app: the provider refuses a disabled client at authorize,
 * token and revoke, the `/v1` bearer check refuses its tokens, and registered
 * origins drop it. `suspended_at` and the reason are what the developer and
 * Connected apps see. Tokens stay, so an unsuspend brings the app back. The
 * first suspension's time stays; a later one only changes the reason.
 */
async function writeSuspension(
  transaction: Transaction,
  {
    clientId,
    ownerUserId,
    policy,
    actorUserId,
    reason,
    now,
  }: {
    clientId: string;
    ownerUserId: string | null;
    policy: Pick<PolicyRow, 'suspendedAt'> | null;
    actorUserId: string;
    reason: string;
    now: Date;
  },
): Promise<void> {
  await transaction
    .update(oauthClient)
    .set({ disabled: true, updatedAt: now })
    .where(eq(oauthClient.clientId, clientId));
  const suspendedAt = policy?.suspendedAt ?? now;
  if (ownerUserId) {
    await transaction
      .insert(oauthAppPolicy)
      .values({ clientId, ownerUserId, suspendedAt, suspensionReason: reason, updatedAt: now })
      .onConflictDoUpdate({
        target: oauthAppPolicy.clientId,
        set: { suspendedAt, suspensionReason: reason, updatedAt: now },
      });
  }
  await transaction
    .insert(partnerAppSuspensionAudit)
    .values({ clientId, ownerUserId, action: 'suspend', actorUserId, reason, createdAt: now });
}

/**
 * Suspends one app. `reason` is shown to the developer on the app's card.
 * Suspending a suspended app keeps its first time and takes the new reason.
 */
export async function suspendPartnerApp(
  database: PartnerModerationDatabase,
  input: { clientId: string; actorUserId: string; reason: string; apply: boolean },
): Promise<PartnerAppAdminReport> {
  const clientId = requireId(input.clientId, 'The client id');
  const actorUserId = requireId(input.actorUserId, 'The actor');
  const reason = partnerModerationReason(input.reason);
  const { apply } = input;
  return inPartnerAdminTransaction(database, apply, async (transaction) => {
    await requireAdminActor(transaction, actorUserId);
    const { app, policy, liveConnections, state } = await readPartnerApp(transaction, clientId);
    const now = new Date();
    const ownerUserId = policy?.ownerUserId ?? app.userId;
    const changes = !state.disabled || !state.suspendedAt || state.suspensionReason !== reason;
    if (apply && changes) {
      await writeSuspension(transaction, { clientId, ownerUserId, policy, actorUserId, reason, now });
    }
    return {
      command: 'suspend',
      applied: apply && changes,
      clientId,
      name: app.name,
      ownerUserId,
      actorUserId,
      liveConnections,
      before: state,
      after: { disabled: true, suspendedAt: state.suspendedAt ?? now.toISOString(), suspensionReason: reason },
      changes,
    };
  });
}

/**
 * Brings one app back with its tokens. Lifting a ban never unsuspends an app,
 * so each comes back on its own, with this. Refused with `developer_banned`
 * while a ban is in force on the app's owner: the ban suspended the app, and
 * unsuspending it would leave a banned developer with a live app.
 *
 * It takes the owner's registration lock before it reads anything, the order a
 * ban uses, so a ban and an unsuspend of one of its apps never interleave: the
 * later one sees what the earlier one committed. `reason` goes to the audit only.
 */
export async function unsuspendPartnerApp(
  database: PartnerModerationDatabase,
  input: { clientId: string; actorUserId: string; reason: string; apply: boolean },
): Promise<PartnerAppAdminReport> {
  const clientId = requireId(input.clientId, 'The client id');
  const actorUserId = requireId(input.actorUserId, 'The actor');
  const reason = partnerModerationReason(input.reason);
  const { apply } = input;
  return inPartnerAdminTransaction(database, apply, async (transaction) => {
    if (apply) {
      // The owner, read without a lock only to name the lock: an app's owner never changes.
      const [owner] = await transaction
        .select({ appOwner: oauthClient.userId, policyOwner: oauthAppPolicy.ownerUserId })
        .from(oauthClient)
        .leftJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClient.clientId))
        .where(eq(oauthClient.clientId, clientId));
      const lockOwner = owner?.policyOwner ?? owner?.appOwner;
      if (lockOwner) {
        await lockDeveloper(transaction, lockOwner);
      }
    }
    await requireAdminActor(transaction, actorUserId);
    const { app, policy, liveConnections, state } = await readPartnerApp(transaction, clientId);
    const ownerUserId = policy?.ownerUserId ?? app.userId;
    if (ownerUserId && (await banInForceFor(transaction, ownerUserId))) {
      throw new PartnerModerationError(
        'developer_banned',
        `The owner of app ${clientId} is banned. Lift the ban before unsuspending the app.`,
      );
    }
    const changes = state.disabled || state.suspendedAt !== null || state.suspensionReason !== null;
    if (apply && changes) {
      const now = new Date();
      await transaction
        .update(oauthClient)
        .set({ disabled: false, updatedAt: now })
        .where(eq(oauthClient.clientId, clientId));
      await transaction
        .update(oauthAppPolicy)
        .set({ suspendedAt: null, suspensionReason: null, updatedAt: now })
        .where(eq(oauthAppPolicy.clientId, clientId));
      await transaction
        .insert(partnerAppSuspensionAudit)
        .values({ clientId, ownerUserId, action: 'unsuspend', actorUserId, reason, createdAt: now });
    }
    return {
      command: 'unsuspend',
      applied: apply && changes,
      clientId,
      name: app.name,
      ownerUserId,
      actorUserId,
      liveConnections,
      before: state,
      after: { disabled: false, suspendedAt: null, suspensionReason: null },
      changes,
    };
  });
}

export interface PartnerDeveloperBanState {
  /** Null only in a dry run's `after`: the row `apply` would write has no id yet. */
  banId: number | null;
  reason: string;
  bannedBy: string;
  bannedAt: string;
}

/** A ban an unban lifts (or would): which account it was made against, and how the unban found it. */
export interface PartnerLiftedBan extends PartnerDeveloperBanState {
  /** The account the ban was made against, which may since have been deleted. */
  userId: string;
  /** `account`: the ban names the given id. `address`: it was made against another account with the same address. */
  matchedBy: 'account' | 'address';
}

export interface PartnerDeveloperAppSummary {
  clientId: string;
  name: string | null;
  /** After the command (or what `apply` would leave). */
  suspended: boolean;
}

export interface PartnerDeveloperBanReport {
  command: 'ban' | 'unban';
  applied: boolean;
  developerUserId: string;
  actorUserId: string;
  /** The ban in force before the command, or null. */
  before: PartnerDeveloperBanState | null;
  /** The ban in force after `apply`, or the one `apply` would leave; null once lifted. */
  after: PartnerDeveloperBanState | null;
  /** False when there was nothing to do: already banned with every app suspended, or not banned. */
  changes: boolean;
  /** The apps this ban suspends (or would). Always empty for unban: lifting a ban suspends and unsuspends nothing. */
  suspendedClientIds: string[];
  /** Unban: every ban in force it lifts (or would). Always empty for ban. */
  liftedBans: PartnerLiftedBan[];
  /** Every app the account owns. */
  apps: PartnerDeveloperAppSummary[];
}

async function banInForce(transaction: Transaction, userId: string, lock: boolean) {
  const query = transaction
    .select()
    .from(partnerDeveloperBans)
    .where(and(eq(partnerDeveloperBans.userId, userId), isNull(partnerDeveloperBans.liftedAt)));
  const [ban] = lock ? await query.for('update') : await query;
  return ban ?? null;
}

function banState(ban: typeof partnerDeveloperBans.$inferSelect | null): PartnerDeveloperBanState | null {
  if (!ban) {
    return null;
  }
  return { banId: ban.id, reason: ban.reason, bannedBy: ban.bannedBy, bannedAt: ban.bannedAt.toISOString() };
}

/**
 * Every app the account owns, by the registration's owner (`oauth_client.user_id`)
 * or by its policy row, in client id order so two runs lock apps in one order.
 */
async function ownedApps(transaction: Transaction, developerUserId: string) {
  return transaction
    .select({
      clientId: oauthClient.clientId,
      name: oauthClient.name,
      userId: oauthClient.userId,
      disabled: oauthClient.disabled,
      policy: oauthAppPolicy,
    })
    .from(oauthClient)
    .leftJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClient.clientId))
    .where(or(eq(oauthClient.userId, developerUserId), eq(oauthAppPolicy.ownerUserId, developerUserId)))
    .orderBy(asc(oauthClient.clientId));
}

/**
 * Bans one developer. In one transaction: records the ban (actor, reason, time)
 * and suspends every app the account owns that is not suspended already, each
 * exactly as `suspendPartnerApp` would, with the ban's reason and an audit row.
 * An app that was already suspended keeps its own, earlier reason.
 *
 * From the moment it commits, every developer console operation of that
 * account is refused with `DEVELOPER_BANNED` (listing, registering, editing,
 * rotating, deleting, webhooks and the email proof), and the suspended apps stop
 * at the token endpoint and `/v1`. Banning a banned account keeps the ban in
 * force as it was and suspends any app that has been unsuspended since.
 *
 * It takes the developer's registration lock first, the one every console
 * change takes, so a registration in flight finishes first and its app is
 * suspended here too, and one queued behind the ban is refused.
 *
 * Refused with `target_is_admin` for the acting admin and for any account with
 * the global admin role, dry run included: their apps are Boardsesh's own.
 */
export async function banPartnerDeveloper(
  database: PartnerModerationDatabase,
  input: {
    developerUserId: string;
    actorUserId: string;
    reason: string;
    apply: boolean;
    /** Defaults to `PARTNER_OAUTH_SECRETS`. Keys the address digest the ban keeps. */
    keyring?: readonly PartnerSecret[];
  },
): Promise<PartnerDeveloperBanReport> {
  const developerUserId = requireId(input.developerUserId, 'The developer');
  const actorUserId = requireId(input.actorUserId, 'The actor');
  const reason = partnerModerationReason(input.reason);
  const { apply } = input;
  const keyring = input.keyring ?? partnerBanKeyringFromEnvironment();
  if (!keyring || keyring.length === 0) {
    throw new PartnerModerationError(
      'keyring_unavailable',
      'PARTNER_OAUTH_SECRETS is needed to record the banned address. Run this where the backend runs.',
    );
  }
  return inPartnerAdminTransaction(database, apply, async (transaction) => {
    // Row locks need a writable transaction; a dry run reads without them.
    if (apply) {
      await lockDeveloper(transaction, developerUserId);
    }
    await requireAdminActor(transaction, actorUserId);
    const developerQuery = transaction
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.id, developerUserId));
    const [developer] = apply ? await developerQuery.for('share') : await developerQuery;
    if (!developer) {
      throw new PartnerModerationError('account_not_found', `No account has id ${developerUserId}.`);
    }
    // A global admin's apps are Boardsesh's own (the local training MCP among
    // them), and an admin banning themself would lock the console. Revoke the
    // role first if an admin account really must be banned.
    if (developerUserId === actorUserId || (await isGlobalAdmin(transaction, developerUserId))) {
      throw new PartnerModerationError(
        'target_is_admin',
        `Account ${developerUserId} is a Boardsesh admin. Admins cannot be banned; revoke the role first.`,
      );
    }

    const before = await banInForce(transaction, developerUserId, apply);
    const apps = await ownedApps(transaction, developerUserId);
    const toSuspend = apps.filter((app) => app.disabled !== true || !app.policy?.suspendedAt);
    const changes = before === null || toSuspend.length > 0;
    const now = new Date();
    let after: PartnerDeveloperBanState | null = banState(before) ?? {
      banId: null,
      reason,
      bannedBy: actorUserId,
      bannedAt: now.toISOString(),
    };

    if (apply && changes) {
      if (!before) {
        const [written] = await transaction
          .insert(partnerDeveloperBans)
          .values({
            userId: developerUserId,
            // Outlives the account: a new account with this address is banned too.
            emailDigest: partnerBanEmailDigest(developer.email, keyring),
            reason,
            bannedBy: actorUserId,
            bannedAt: now,
          })
          .returning();
        after = banState(written);
      }
      for (const app of toSuspend) {
        await writeSuspension(transaction, {
          clientId: app.clientId,
          ownerUserId: app.policy?.ownerUserId ?? app.userId,
          policy: app.policy,
          actorUserId,
          reason: app.policy?.suspendedAt && app.policy.suspensionReason ? app.policy.suspensionReason : reason,
          now,
        });
      }
    }

    return {
      command: 'ban',
      applied: apply && changes,
      developerUserId,
      actorUserId,
      before: banState(before),
      after,
      changes,
      suspendedClientIds: toSuspend.map((app) => app.clientId),
      liftedBans: [],
      apps: apps.map((app) => ({ clientId: app.clientId, name: app.name, suspended: true })),
    };
  });
}

/**
 * Lifts the bans in force on one developer, keeping each row with who lifted
 * it, when and why. The account can use the console again at once. Its apps
 * stay suspended: unsuspend each one that should come back.
 *
 * `developerUserId` need not be a live account, because a ban outlives the
 * account it was made against. It finds:
 *
 * - the ban in force made against that id, whether or not the account still
 *   exists (a banned developer who deleted their account);
 * - when the id is a live account, every ban in force whose address digest
 *   matches that account's current address: the ban a deleted account left
 *   behind, which is what now blocks this new account with the same address.
 *
 * An id with no account and no ban row at all is refused as `account_not_found`
 * (a typo). Without the keyring only bans made against the id itself are found.
 */
export async function unbanPartnerDeveloper(
  database: PartnerModerationDatabase,
  input: {
    developerUserId: string;
    actorUserId: string;
    reason: string;
    apply: boolean;
    /** Defaults to `PARTNER_OAUTH_SECRETS`. Finds bans by the account's address digest. */
    keyring?: readonly PartnerSecret[];
  },
): Promise<PartnerDeveloperBanReport> {
  const developerUserId = requireId(input.developerUserId, 'The developer');
  const actorUserId = requireId(input.actorUserId, 'The actor');
  const reason = partnerModerationReason(input.reason);
  const { apply } = input;
  const keyring = input.keyring ?? partnerBanKeyringFromEnvironment();
  return inPartnerAdminTransaction(database, apply, async (transaction) => {
    if (apply) {
      await lockDeveloper(transaction, developerUserId);
    }
    await requireAdminActor(transaction, actorUserId);
    const [account] = await transaction.select({ email: users.email }).from(users).where(eq(users.id, developerUserId));
    if (!account) {
      const [anyBan] = await transaction
        .select({ id: partnerDeveloperBans.id })
        .from(partnerDeveloperBans)
        .where(eq(partnerDeveloperBans.userId, developerUserId))
        .limit(1);
      if (!anyBan) {
        throw new PartnerModerationError('account_not_found', `No account or ban has id ${developerUserId}.`);
      }
    }
    const digests =
      account && keyring && keyring.length > 0 ? partnerBanEmailDigestCandidates(account.email, keyring) : [];
    const query = transaction
      .select()
      .from(partnerDeveloperBans)
      .where(
        and(
          isNull(partnerDeveloperBans.liftedAt),
          digests.length > 0
            ? or(eq(partnerDeveloperBans.userId, developerUserId), inArray(partnerDeveloperBans.emailDigest, digests))
            : eq(partnerDeveloperBans.userId, developerUserId),
        ),
      )
      .orderBy(asc(partnerDeveloperBans.id));
    const inForce = apply ? await query.for('update') : await query;
    const liftedBans: PartnerLiftedBan[] = inForce.map((ban) => ({
      ...(banState(ban) as PartnerDeveloperBanState),
      userId: ban.userId,
      matchedBy: ban.userId === developerUserId ? 'account' : 'address',
    }));
    const changes = inForce.length > 0;
    if (apply && changes) {
      await transaction
        .update(partnerDeveloperBans)
        .set({ liftedAt: new Date(), liftedBy: actorUserId, liftReason: reason })
        .where(
          inArray(
            partnerDeveloperBans.id,
            inForce.map((ban) => ban.id),
          ),
        );
    }
    const apps = account ? await ownedApps(transaction, developerUserId) : [];
    const ownBan = inForce.find((ban) => ban.userId === developerUserId) ?? inForce[0] ?? null;
    return {
      command: 'unban',
      applied: apply && changes,
      developerUserId,
      actorUserId,
      before: banState(ownBan),
      after: null,
      changes,
      suspendedClientIds: [],
      liftedBans,
      apps: apps.map((app) => ({
        clientId: app.clientId,
        name: app.name,
        suspended: app.disabled === true || Boolean(app.policy?.suspendedAt),
      })),
    };
  });
}

export interface PartnerDeveloperEmailReport {
  command: 'verify-email';
  applied: boolean;
  developerUserId: string;
  actorUserId: string;
  /** The account's current address: the one the proof is bound to. */
  email: string;
  /** The address was proven already, by the emailed link or an earlier vouch, so there was nothing to do. */
  alreadyVerified: boolean;
  /** What the proof held before. Null when it was verified already. */
  previousProof: PartnerDeveloperEmailPreviousProof | null;
  /** A link mailed earlier had not expired yet. The vouch voids it (or would). */
  voidsLiveLink: boolean;
  /** False when the address was verified already: nothing is written, not even an audit row. */
  changes: boolean;
}

/**
 * Marks one developer's current account email as verified for the developer
 * console, on an admin's word instead of the emailed link: for developers the
 * owner onboarded in person, so `open` mode does not lock them out. In one
 * transaction it writes the proof row exactly as a confirmed link leaves it
 * (`vouchPartnerDeveloperEmail`, which voids any link still outstanding) and an
 * audit row in `partner_developer_email_vouches`: the admin, the account, the
 * reason, what the proof held before, and a keyed digest of the address.
 *
 * The proof binds to the address the account has now, read FOR SHARE, so an
 * email change cannot slip in between: a later email change voids it, as it
 * voids a confirmed link. `email` is the address the admin checked (the admin
 * page shows it in the confirm dialog, the dry run reports it), required with
 * `apply`: when the account's address no longer equals it exactly, the vouch is
 * refused with `email_changed`, so an admin never vouches for an address they
 * did not see. It sends no email, and neither the proof email's send caps nor
 * the `developer-registration` pause apply. Already verified for the current
 * address: `changes` is false and nothing is written.
 *
 * Refused with `developer_banned` while a ban covers the account (by id or by
 * address), `email_undeliverable` for an address no email could reach (a
 * confirmed link needs one too), and `keyring_unavailable` without
 * `PARTNER_OAUTH_SECRETS`. Takes the developer's registration lock first, the
 * one a ban takes, so a ban and a vouch never interleave.
 */
export async function verifyPartnerDeveloperEmail(
  database: PartnerModerationDatabase,
  input: {
    developerUserId: string;
    actorUserId: string;
    reason: string;
    apply: boolean;
    /** The address the admin checked. Required with `apply`; a dry run without it reports the current one. */
    email?: string;
    /** Defaults to `PARTNER_OAUTH_SECRETS`. Keys the address digest the audit keeps and the ban lookup. */
    keyring?: readonly PartnerSecret[];
  },
): Promise<PartnerDeveloperEmailReport> {
  const developerUserId = requireId(input.developerUserId, 'The developer');
  const actorUserId = requireId(input.actorUserId, 'The actor');
  const reason = partnerModerationReason(input.reason);
  const { apply, email: checkedEmail } = input;
  if (checkedEmail !== undefined && (typeof checkedEmail !== 'string' || checkedEmail.length === 0)) {
    throw new PartnerModerationError('invalid_input', 'The checked email must be the address you were shown.');
  }
  if (apply && checkedEmail === undefined) {
    throw new PartnerModerationError(
      'invalid_input',
      'Name the address you checked: a vouch only applies to the address you saw.',
    );
  }
  const keyring = input.keyring ?? partnerBanKeyringFromEnvironment();
  if (!keyring || keyring.length === 0) {
    throw new PartnerModerationError(
      'keyring_unavailable',
      'PARTNER_OAUTH_SECRETS is needed to record the verified address. Run this where the backend runs.',
    );
  }
  return inPartnerAdminTransaction(database, apply, async (transaction) => {
    if (apply) {
      await lockDeveloper(transaction, developerUserId);
    }
    await requireAdminActor(transaction, actorUserId);
    const developerQuery = transaction.select({ email: users.email }).from(users).where(eq(users.id, developerUserId));
    // The address the proof binds to: an email change waits until this commits.
    const [developer] = apply ? await developerQuery.for('share') : await developerQuery;
    if (!developer) {
      throw new PartnerModerationError('account_not_found', `No account has id ${developerUserId}.`);
    }
    // Exact, as the proof's own match is: a case-only change is a different address to vouch for.
    if (checkedEmail !== undefined && developer.email !== checkedEmail) {
      throw new PartnerModerationError(
        'email_changed',
        `Account ${developerUserId}'s email changed since you checked it. Reload, check the new address, and try again.`,
      );
    }
    if (await isPartnerDeveloperBanned(transaction, developerUserId, keyring)) {
      throw new PartnerModerationError(
        'developer_banned',
        `Account ${developerUserId} is banned from the developer console. Lift the ban first.`,
      );
    }
    if (!deliverableEmailSchema.safeParse(developer.email).success) {
      throw new PartnerModerationError(
        'email_undeliverable',
        `Account ${developerUserId} has no address an email could reach, so there is nothing to verify.`,
      );
    }
    const now = new Date();
    const state = await vouchPartnerDeveloperEmail(transaction, {
      userId: developerUserId,
      email: developer.email,
      apply,
      now,
    });
    const changes = !state.alreadyVerified;
    if (apply && !state.alreadyVerified) {
      await transaction.insert(partnerDeveloperEmailVouches).values({
        userId: developerUserId,
        emailDigest: partnerBanEmailDigest(developer.email, keyring),
        previousProof: state.previousProof,
        actorUserId,
        reason,
        createdAt: now,
      });
    }
    return {
      command: 'verify-email',
      applied: apply && changes,
      developerUserId,
      actorUserId,
      email: developer.email,
      alreadyVerified: state.alreadyVerified,
      previousProof: state.alreadyVerified ? null : state.previousProof,
      voidsLiveLink: !state.alreadyVerified && state.liveLink,
      changes,
    };
  });
}
