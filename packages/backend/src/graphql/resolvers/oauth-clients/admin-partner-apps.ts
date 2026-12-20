import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import {
  oauthAppPolicy,
  oauthClient,
  oauthConnections,
  partnerAppSuspensionAudit,
  partnerDeveloperBans,
  users,
} from '@boardsesh/db/schema/auth';
import { communityRoles, partnerAppCapAudit } from '@boardsesh/db/schema/app';
import { rolesGrantAdmin } from '@boardsesh/community-roles';
import type {
  AdminPartnerApp,
  AdminPartnerAppConnection,
  AdminPartnerDeveloperBan,
  ConnectionContext,
} from '@boardsesh/shared-schema';
import { partnerBanEmailDigestCandidates, partnerBanKeyringFromEnvironment } from '../../../auth/partner/developer-ban';
import { readVerifiedPartnerDeveloperEmails } from '../../../auth/partner/developer-email';
import { db } from '../../../db/client';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { requireAdmin } from '../social/roles';

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const connectionCap = z.number().int().min(0).max(POSTGRES_INTEGER_MAX);
export const AdminPartnerAppsInputSchema = z.object({
  query: z.string().trim().max(200).nullish(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .nullish()
    .transform((limit) => limit ?? 50),
  offset: z
    .number()
    .int()
    .min(0)
    .max(POSTGRES_INTEGER_MAX)
    .nullish()
    .transform((offset) => offset ?? 0),
});
export const UpdatePartnerAppLimitsInputSchema = z.object({
  clientId: z.string().min(1).max(200),
  maxActiveConnections: connectionCap,
  maxNewConnectionsPerDay: connectionCap,
});

export type DirectoryDatabase = Pick<typeof db, 'select' | 'selectDistinctOn'>;

function appSelection(database: DirectoryDatabase) {
  return database
    .select({
      clientId: oauthAppPolicy.clientId,
      name: oauthClient.name,
      publisherName: oauthAppPolicy.publisherName,
      ownerUserId: oauthAppPolicy.ownerUserId,
      ownerName: users.name,
      ownerEmail: users.email,
      homepageUrl: oauthClient.uri,
      createdAt: oauthAppPolicy.createdAt,
      disabled: oauthClient.disabled,
      suspendedAt: oauthAppPolicy.suspendedAt,
      suspensionReason: oauthAppPolicy.suspensionReason,
      maxActiveConnections: oauthAppPolicy.maxActiveConnections,
      maxNewConnectionsPerDay: oauthAppPolicy.maxNewConnectionsPerDay,
    })
    .from(oauthAppPolicy)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAppPolicy.clientId))
    .innerJoin(users, eq(users.id, oauthAppPolicy.ownerUserId));
}

type AppRow = Awaited<ReturnType<typeof appSelection>>[number];

/** The latest suspension's admin for each suspended app, one row per app. */
function suspendedBy(database: DirectoryDatabase, clientIds: string[]) {
  if (clientIds.length === 0) {
    return Promise.resolve([]);
  }
  return database
    .selectDistinctOn([partnerAppSuspensionAudit.clientId], {
      clientId: partnerAppSuspensionAudit.clientId,
      actorUserId: partnerAppSuspensionAudit.actorUserId,
      actorName: users.name,
    })
    .from(partnerAppSuspensionAudit)
    .leftJoin(users, eq(users.id, partnerAppSuspensionAudit.actorUserId))
    .where(and(inArray(partnerAppSuspensionAudit.clientId, clientIds), eq(partnerAppSuspensionAudit.action, 'suspend')))
    .orderBy(
      partnerAppSuspensionAudit.clientId,
      desc(partnerAppSuspensionAudit.createdAt),
      desc(partnerAppSuspensionAudit.id),
    );
}

/** The ban in force on each owner that has one: at most one per account (a partial unique index). */
/** An account to look bans up for: its id and its current address, when it still exists. */
export interface BanOwner {
  userId: string;
  email: string | null;
}

/**
 * The ban in force on each owner that has one, the way the developer console
 * decides (`isPartnerDeveloperBanned`): a ban made against the account, or one
 * whose address digest matches the account's current address, which is how a
 * ban outlives a deleted account and covers a new account with that address. A
 * ban against the account itself wins over an address match. Without the
 * partner keyring only bans made against the account are found.
 */
export async function readBansInForce(
  database: DirectoryDatabase,
  owners: readonly BanOwner[],
): Promise<Map<string, AdminPartnerDeveloperBan>> {
  if (owners.length === 0) {
    return new Map();
  }
  const keyring = partnerBanKeyringFromEnvironment();
  const ownerByDigest = new Map<string, string>();
  for (const owner of owners) {
    if (!keyring || keyring.length === 0 || !owner.email) {
      continue;
    }
    for (const digest of partnerBanEmailDigestCandidates(owner.email, keyring)) {
      ownerByDigest.set(digest, owner.userId);
    }
  }
  const ownerIds = owners.map((owner) => owner.userId);
  const digests = [...ownerByDigest.keys()];
  const rows = await database
    .select({
      bannedUserId: partnerDeveloperBans.userId,
      emailDigest: partnerDeveloperBans.emailDigest,
      reason: partnerDeveloperBans.reason,
      bannedAt: partnerDeveloperBans.bannedAt,
      bannedByUserId: partnerDeveloperBans.bannedBy,
      bannedByName: users.name,
    })
    .from(partnerDeveloperBans)
    .leftJoin(users, eq(users.id, partnerDeveloperBans.bannedBy))
    .where(
      and(
        isNull(partnerDeveloperBans.liftedAt),
        digests.length > 0
          ? or(inArray(partnerDeveloperBans.userId, ownerIds), inArray(partnerDeveloperBans.emailDigest, digests))
          : inArray(partnerDeveloperBans.userId, ownerIds),
      ),
    )
    .orderBy(asc(partnerDeveloperBans.id));
  const bans = new Map<string, AdminPartnerDeveloperBan>();
  for (const { emailDigest, bannedAt, ...row } of rows) {
    const byAccount = ownerIds.includes(row.bannedUserId);
    const resolveOwnerId = () => {
      if (byAccount) {
        return row.bannedUserId;
      }
      if (emailDigest) {
        return ownerByDigest.get(emailDigest);
      }
      return undefined;
    };
    const ownerId = resolveOwnerId();
    if (!ownerId || (bans.get(ownerId) && !byAccount)) {
      continue;
    }
    bans.set(ownerId, { ...row, bannedAt: bannedAt.toISOString(), matchedByAddress: !byAccount });
  }
  return bans;
}

/**
 * The owners holding the global admin role, by the predicate `requireAdmin` uses.
 * Their apps are Boardsesh's own (the local training MCP is registered by an
 * admin through the console), which the page labels and will not ban. Only the
 * yes or no leaves this function, never the roles.
 */
async function globalAdmins(database: DirectoryDatabase, ownerIds: string[]): Promise<Set<string>> {
  if (ownerIds.length === 0) {
    return new Set();
  }
  const roles = await database
    .select({ userId: communityRoles.userId, role: communityRoles.role, boardType: communityRoles.boardType })
    .from(communityRoles)
    .where(inArray(communityRoles.userId, ownerIds));
  return new Set(
    ownerIds.filter((ownerId) => rolesGrantAdmin(roles.filter((candidate) => candidate.userId === ownerId))),
  );
}

async function presentApps(database: DirectoryDatabase, rows: AppRow[], now: Date): Promise<AdminPartnerApp[]> {
  if (rows.length === 0) {
    return [];
  }
  const appIds = rows.map((app) => app.clientId);
  const suspendedIds = rows
    .filter((app) => app.suspendedAt !== null || app.disabled === true)
    .map((app) => app.clientId);
  // Separate grouped counts avoid multiplying connections by token/grant rows.
  // Approval-only connections have no connectedAt and never count. A revoked
  // connection still counts toward the same rolling-day admission limit.
  const ownerIds = [...new Set(rows.map((app) => app.ownerUserId))];
  const [activeCounts, recentCounts, suspensions, bans, adminOwners, verifiedOwners] = await Promise.all([
    database
      .select({ clientId: oauthConnections.clientId, connections: count() })
      .from(oauthConnections)
      .where(
        and(
          inArray(oauthConnections.clientId, appIds),
          isNotNull(oauthConnections.connectedAt),
          isNull(oauthConnections.revokedAt),
        ),
      )
      .groupBy(oauthConnections.clientId),
    database
      .select({ clientId: oauthConnections.clientId, connections: count() })
      .from(oauthConnections)
      .where(
        and(
          inArray(oauthConnections.clientId, appIds),
          gt(oauthConnections.connectedAt, new Date(now.getTime() - 24 * 60 * 60 * 1000)),
        ),
      )
      .groupBy(oauthConnections.clientId),
    suspendedBy(database, suspendedIds),
    readBansInForce(
      database,
      ownerIds.map((userId) => ({
        userId,
        email: rows.find((app) => app.ownerUserId === userId)?.ownerEmail ?? null,
      })),
    ),
    globalAdmins(database, ownerIds),
    readVerifiedPartnerDeveloperEmails(database, ownerIds),
  ]);
  const activeByClient = new Map(activeCounts.map((row) => [row.clientId, row.connections]));
  const recentByClient = new Map(recentCounts.map((row) => [row.clientId, row.connections]));
  const suspensionByClient = new Map(suspensions.map((row) => [row.clientId, row]));
  return rows.map((app) => {
    const suspension = suspensionByClient.get(app.clientId);
    return {
      ...app,
      createdAt: app.createdAt.toISOString(),
      disabled: app.disabled === true,
      suspendedAt: app.suspendedAt?.toISOString() ?? null,
      suspendedByUserId: suspension?.actorUserId ?? null,
      suspendedByName: suspension?.actorName ?? null,
      ownerBan: bans.get(app.ownerUserId) ?? null,
      ownerIsAdmin: adminOwners.has(app.ownerUserId),
      ownerEmailVerified: verifiedOwners.has(app.ownerUserId),
      activeConnections: activeByClient.get(app.clientId) ?? 0,
      newConnectionsLast24Hours: recentByClient.get(app.clientId) ?? 0,
    };
  });
}

/**
 * Directory rows matching `condition`, newest first, as the admin page shows
 * them. The moderation operations return the apps they changed through this.
 */
export async function readDirectoryApps(
  database: DirectoryDatabase,
  condition: SQL | undefined,
): Promise<AdminPartnerApp[]> {
  const rows = await appSelection(database)
    .where(condition)
    .orderBy(desc(oauthAppPolicy.createdAt), desc(oauthAppPolicy.clientId));
  return presentApps(database, rows, new Date());
}

export const adminPartnerAppQueries = {
  adminPartnerApps: async (
    _: unknown,
    { input }: { input?: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerAppConnection> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'adminPartnerApps');
    const { query, limit, offset } = validateInput(AdminPartnerAppsInputSchema, input ?? {}, 'input');
    const escapedQuery = query?.replace(/[\\%_]/g, '\\$&');
    const condition = escapedQuery
      ? or(
          ilike(oauthClient.name, `%${escapedQuery}%`),
          ilike(oauthAppPolicy.clientId, `%${escapedQuery}%`),
          ilike(oauthAppPolicy.publisherName, `%${escapedQuery}%`),
          ilike(users.name, `%${escapedQuery}%`),
          ilike(users.email, `%${escapedQuery}%`),
        )
      : undefined;
    const [totals, page] = await Promise.all([
      db
        .select({ total: count() })
        .from(oauthAppPolicy)
        .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAppPolicy.clientId))
        .innerJoin(users, eq(users.id, oauthAppPolicy.ownerUserId))
        .where(condition),
      appSelection(db)
        .where(condition)
        .orderBy(desc(oauthAppPolicy.createdAt), desc(oauthAppPolicy.clientId))
        .limit(limit + 1)
        .offset(offset),
    ]);
    return {
      apps: await presentApps(db, page.slice(0, limit), new Date()),
      totalCount: totals[0]?.total ?? 0,
      hasMore: page.length > limit,
    };
  },
};

export const adminPartnerAppMutations = {
  updatePartnerAppLimits: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<AdminPartnerApp> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 20, 'updatePartnerAppLimits');
    const limits = validateInput(UpdatePartnerAppLimitsInputSchema, input, 'input');
    return db.transaction(async (transaction) => {
      // Only this policy row is locked: issuers hold user/connection locks
      // before this same policy lock. This operation never locks those rows.
      const [previous] = await transaction
        .select()
        .from(oauthAppPolicy)
        .where(eq(oauthAppPolicy.clientId, limits.clientId))
        .for('no key update');
      if (!previous) {
        throw new GraphQLError('App not found.', { extensions: { code: 'NOT_FOUND' } });
      }
      await transaction
        .update(oauthAppPolicy)
        .set({
          maxActiveConnections: limits.maxActiveConnections,
          maxNewConnectionsPerDay: limits.maxNewConnectionsPerDay,
          updatedAt: new Date(),
        })
        .where(eq(oauthAppPolicy.clientId, limits.clientId));
      await transaction.insert(partnerAppCapAudit).values({
        clientId: limits.clientId,
        performedBy: ctx.userId!,
        previousMaxActiveConnections: previous.maxActiveConnections,
        previousMaxNewConnectionsPerDay: previous.maxNewConnectionsPerDay,
        maxActiveConnections: limits.maxActiveConnections,
        maxNewConnectionsPerDay: limits.maxNewConnectionsPerDay,
      });
      const rows = await appSelection(transaction).where(eq(oauthAppPolicy.clientId, limits.clientId));
      const [updated] = await presentApps(transaction, rows, new Date());
      if (!updated) {
        throw new Error('Updated app disappeared.');
      }
      return updated;
    });
  },
};
