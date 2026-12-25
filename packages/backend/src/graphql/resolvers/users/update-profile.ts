import { eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import * as Sentry from '@sentry/node';
import type { ConnectionContext, UserProfile } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { acceptedAvatarUrl } from '../../../lib/avatar-url';
import { getMediaPublicBaseUrl } from '../../../storage/s3';
import { logger } from '../../../utils/logger';
import { getPostgresErrorCode } from '../../../utils/postgres-errors';
import { markErrorReported } from '../../../utils/sentry-dedupe';
import { UpdateProfileInputSchema } from '../../../validation/schemas';
import { requireAuthenticated, validateInput } from '../shared/helpers';
import { FAVORITE_COUNT_SUBQUERY } from './favorite-count';
import { loadProfileRoleFlags } from './role-flags';

/**
 * The picture address to write. One that is already on the account is kept
 * wherever it is hosted: a client that sends the whole form back must still be
 * able to save a name.
 */
async function avatarUrlToSave(tx: DbTransaction, userId: string, requested: string): Promise<string> {
  const accepted = acceptedAvatarUrl(requested, getMediaPublicBaseUrl());
  if (accepted) {
    return accepted;
  }
  const [saved] = await tx
    .select({ avatarUrl: dbSchema.userProfiles.avatarUrl, image: dbSchema.users.image })
    .from(dbSchema.users)
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .where(eq(dbSchema.users.id, userId))
    .limit(1);
  if (saved && (requested === saved.avatarUrl || requested === saved.image)) {
    return requested;
  }
  throw new GraphQLError("This picture can't be used. Upload a photo instead.", {
    extensions: { code: 'AVATAR_URL_NOT_ALLOWED' },
  });
}

/**
 * Update the authenticated user's profile
 */
export async function updateProfile(
  _: unknown,
  { input }: { input: { displayName?: string; avatarUrl?: string } },
  ctx: ConnectionContext,
): Promise<UserProfile> {
  requireAuthenticated(ctx);
  validateInput(UpdateProfileInputSchema, input, 'input');

  const userId = ctx.userId!;

  try {
    const row = await db.transaction(async (tx) => {
      // Upsert only the fields the caller actually sent, so an omitted field
      // keeps its existing value (partial-update semantics). Both fields are
      // optional in the input schema; with neither present there is nothing
      // to write, and an empty `set` would be invalid SQL — so skip the
      // write entirely in that case.
      const profileUpdates: { displayName?: string; avatarUrl?: string } = {};
      if (input.displayName !== undefined) {
        profileUpdates.displayName = input.displayName;
      }
      if (input.avatarUrl !== undefined) {
        profileUpdates.avatarUrl = await avatarUrlToSave(tx, userId, input.avatarUrl);
      }

      if (Object.keys(profileUpdates).length > 0) {
        // `updated_at` only has `defaultNow()`, so without stamping it here
        // the column records profile CREATION and never moves again. The
        // setters sitemap reads it as the identity half of a page's
        // `<lastmod>` (#5206): unstamped, a display-name or avatar change
        // rewrites the page's h1, summary, avatar and JSON-LD while the
        // sitemap goes on advertising the old date.
        const stampedUpdates = { ...profileUpdates, updatedAt: new Date() };
        await tx
          .insert(dbSchema.userProfiles)
          .values({ userId, ...stampedUpdates })
          .onConflictDoUpdate({ target: dbSchema.userProfiles.userId, set: stampedUpdates });
      }

      // One round trip to load the merged profile, mirroring the `profile`
      // query so both stay a single correlated-subquery select instead of the
      // previous 4 sequential, un-transactioned round trips (issue #3603).
      const [loadedRow] = await tx
        .select({
          id: dbSchema.users.id,
          email: dbSchema.users.email,
          name: dbSchema.users.name,
          image: dbSchema.users.image,
          createdAt: dbSchema.users.createdAt,
          displayName: dbSchema.userProfiles.displayName,
          avatarUrl: dbSchema.userProfiles.avatarUrl,
          favoriteCount: FAVORITE_COUNT_SUBQUERY,
        })
        .from(dbSchema.users)
        .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
        .where(eq(dbSchema.users.id, userId))
        .limit(1);

      return loadedRow;
    });

    if (!row) {
      // The authenticated user row vanished mid-request — return a clean,
      // client-safe error instead of dereferencing undefined.
      throw new GraphQLError('Your account could not be found.', {
        extensions: { code: 'USER_NOT_FOUND' },
      });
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
    };
  } catch (error) {
    // A GraphQLError here is already client-safe and intentional (the
    // USER_NOT_FOUND above, a picture we don't take) — let it through untouched.
    if (error instanceof GraphQLError) {
      throw error;
    }

    // drizzle masks the driver failure as "Failed query: <sql>" and keeps the
    // real PostgresError on `.cause`. Capture the true cause (with its pg
    // code) to Sentry, and hand the client a generic message rather than the
    // raw SQL that used to leak straight through (issues #3603, #3183).
    const pgCode = getPostgresErrorCode(error);
    logger.error('[updateProfile] db failure', { userId, pgCode, error });
    Sentry.captureException(error instanceof Error ? (error.cause ?? error) : error, {
      tags: { source: 'updateProfile', transport: ctx.transport, pgCode: pgCode ?? 'unknown' },
      extra: {
        userId,
        hasDisplayName: input.displayName !== undefined,
        hasAvatarUrl: input.avatarUrl !== undefined,
      },
    });
    const clientSafeError = new GraphQLError('Could not save your profile. Please try again.', {
      extensions: { code: 'PROFILE_UPDATE_FAILED' },
    });
    // Defensive dedupe: we've already captured above, so mark the thrown
    // error reported. The targeted maskError leaves this clean GraphQLError
    // untouched (not a DB-leak), so no other capture path fires for it today
    // — but if one ever logs it, `wasErrorReported` keeps it to one event.
    markErrorReported(clientSafeError);
    throw clientSafeError;
  }
}
