import { eq, and, count } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type {
  ConnectionContext,
  UserProfile,
  AuroraCredentialStatus,
  DeleteAccountInfo,
} from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, validateInput } from '../shared/helpers';
import { BoardNameSchema } from '../../../validation/schemas';
import { getAuroraCredentialStatuses } from '../../../services/aurora-credentials';
import { mapAuroraCredentialStatus } from './credential-status';
import { loadProfileRoleFlags } from './role-flags';
import { FAVORITE_COUNT_SUBQUERY } from './favorite-count';

export const userQueries = {
  authenticatedUserId: (_: unknown, __: unknown, ctx: ConnectionContext): string => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      throw new GraphQLError('Authentication required', { extensions: { code: 'UNAUTHENTICATED' } });
    }
    return ctx.userId;
  },

  /**
   * Get the authenticated user's profile
   */
  profile: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<UserProfile | null> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }

    const [row] = await db
      .select({
        id: dbSchema.users.id,
        email: dbSchema.users.email,
        name: dbSchema.users.name,
        image: dbSchema.users.image,
        createdAt: dbSchema.users.createdAt,
        displayName: dbSchema.userProfiles.displayName,
        avatarUrl: dbSchema.userProfiles.avatarUrl,
        leaderboardVisibility: dbSchema.userProfiles.leaderboardVisibility,
        gymScreenVisibility: dbSchema.userProfiles.gymScreenVisibility,
        favoriteCount: FAVORITE_COUNT_SUBQUERY,
      })
      .from(dbSchema.users)
      .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
      .where(eq(dbSchema.users.id, ctx.userId))
      .limit(1);

    if (!row) {
      return null;
    }

    const { isTester, isAdmin } = await loadProfileRoleFlags(row.id);

    return {
      id: row.id,
      email: row.email,
      displayName: row.displayName || row.name || undefined,
      avatarUrl: row.avatarUrl || row.image || undefined,
      isTester,
      isAdmin,
      createdAt: row.createdAt.toISOString(),
      favoriteCount: row.favoriteCount,
      // LEFT JOIN: a climber with no user_profiles row yet reads NULL even
      // though the column is NOT NULL, so fall back to the column default.
      leaderboardVisibility: row.leaderboardVisibility ?? 'public',
      gymScreenVisibility: row.gymScreenVisibility ?? 'public',
    };
  },

  /**
   * Get all Aurora credentials for the authenticated user
   */
  auroraCredentials: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<AuroraCredentialStatus[]> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return [];
    }

    const credentials = await getAuroraCredentialStatuses(ctx.userId);

    return credentials.map(mapAuroraCredentialStatus);
  },

  /**
   * Get a specific Aurora credential for the authenticated user by board type
   */
  auroraCredential: async (_: unknown, { boardType }: { boardType: string }, ctx: ConnectionContext) => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }

    validateInput(BoardNameSchema, boardType, 'boardType');

    const credential = (await getAuroraCredentialStatuses(ctx.userId)).find((status) => status.boardType === boardType);
    if (!credential) return null;

    return {
      boardType: credential.boardType,
      username: credential.auroraUsername,
      userId: credential.auroraUserId ?? undefined,
      syncedAt: credential.lastSyncAt ?? undefined,
      token: credential.syncStatus !== 'linked' ? '[ENCRYPTED]' : undefined,
    };
  },

  /**
   * Get info needed before account deletion (published climb count)
   */
  deleteAccountInfo: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<DeleteAccountInfo> => {
    requireAuthenticated(ctx);

    const result = await db
      .select({ count: count() })
      .from(dbSchema.boardClimbs)
      .where(and(eq(dbSchema.boardClimbs.userId, ctx.userId!), eq(dbSchema.boardClimbs.isDraft, false)));

    return {
      publishedClimbCount: result[0]?.count ?? 0,
    };
  },
};
