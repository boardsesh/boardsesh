import { eq, and, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/node';
import { executeFirstRow } from '@boardsesh/db/client';
import type {
  ConnectionContext,
  UserProfile,
  AuroraCredentialStatus,
  DeleteAccountInput,
  ProviderSyncRequest,
  LeaderboardVisibility,
} from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { coalesceInteractiveRun, ensureProviderSyncControl, lockProviderSyncControl } from '@boardsesh/db/queries';
import { loadProfileRoleFlags } from './role-flags';
import { FAVORITE_COUNT_SUBQUERY } from './favorite-count';
import { logger } from '../../../utils/logger';
import { markErrorReported } from '../../../utils/sentry-dedupe';
import { getPostgresErrorCode } from '../../../utils/postgres-errors';
import {
  UpdateProfileInputSchema,
  SaveAuroraCredentialInputSchema,
  AuroraBoardNameSchema,
  DeleteAccountInputSchema,
  ProviderSyncBoardTypeSchema,
} from '../../../validation/schemas';
import {
  deleteAuroraCredential,
  DuplicateBoardLinkError,
  requestProviderSyncOn,
  saveAuroraCredential,
} from '../../../services/aurora-credentials';
import { mapAuroraCredentialStatus } from './credential-status';
import type { AuroraBoardName } from '@boardsesh/shared-schema';
import { deleteClimbDependentRows, groupClimbUuidsByBoardType } from '../climbs/climb-cleanup';
import { deleteAccountSprayWalls } from './delete-account-spray-walls';
import { purgeDeletedSprayWallPhotos } from '../board/spray-wall-moderation';
import { lockOwnedAppsForDeletion, PARTNER_APP_LOCK_BUSY } from '../../../auth/partner/locks';
import { retryAccountDeletion, withdrawDeletedAccountContent } from './delete-account-privacy';
import { deleteAccountBoards } from './delete-account-boards';
import { publishBoardQueuePreviewTombstoneForBoard } from '../../../services/board-queue-preview-tombstone';
import { enqueuePosthogPersonDeletion } from '../../../services/analytics/posthog-person-deletion';
import { currentStoreAccountDeletionConfiguration } from '../../../auth/current-store/authority-configuration';
import {
  captureFixedSystemOwnerOrderMode,
  lockCooperativeFixedSystemOwnerTransaction,
} from '../../../services/fixed-system-owner-order';
import { FixedSystemOwnerOrderError } from '@boardsesh/db/fixed-system-owner-order';
import {
  captureAccountDeletionCommand,
  lockReservedDeletionSubject,
  type CapturedAccountDeletionCommand,
  type ReservedDeletionSubject,
} from '../../../auth/current-store/account-deletion';
import {
  beginIdentityAccountDeletion,
  beginLegacyAccountDeletion,
  deleteIdentityAccount,
  recordIdentityAccountDeletion,
  releasePreparedAccountEmails,
  type LegacyDeletionProjection,
} from '../../../auth/authority/account-deletion';
import { CurrentStoreFoundationError } from '../../../auth/current-store/foundation-context';

/** Credential statuses a sync can run from; `expired` needs a relink first. */
const SYNCABLE_CREDENTIAL_STATUSES = ['pending', 'active', 'error'];

/**
 * Fixed vocabulary for the staged-deletion log line: our own enums or a
 * SQLSTATE, never a driver message or detail, which can quote the email.
 */
function stagedDeletionFailureCode(error: unknown): string {
  if (error instanceof CurrentStoreFoundationError || error instanceof FixedSystemOwnerOrderError) return error.code;
  if (error instanceof GraphQLError && typeof error.extensions.code === 'string') return error.extensions.code;
  const postgresCode = getPostgresErrorCode(error);
  return postgresCode && /^[0-9A-Z]{5}$/.test(postgresCode) ? postgresCode : 'unexpected';
}

function logStagedDeletionFailure(failureCode: string): void {
  logger.error('[deleteAccount] Staged account deletion failed', { failureCode });
}

/** What a climber sees when deletion cannot run right now; the cause is logged, never shown. */
function accountDeletionUnavailable(): GraphQLError {
  return new GraphQLError('Account deletion is temporarily unavailable.', {
    extensions: { code: 'SERVICE_UNAVAILABLE', http: { status: 503 } },
  });
}

export const userMutations = {
  /**
   * Update the authenticated user's profile
   */
  updateProfile: async (
    _: unknown,
    {
      input,
    }: {
      input: {
        displayName?: string;
        avatarUrl?: string;
        leaderboardVisibility?: LeaderboardVisibility;
        gymScreenVisibility?: LeaderboardVisibility;
      };
    },
    ctx: ConnectionContext,
  ): Promise<UserProfile> => {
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
        const profileUpdates: {
          displayName?: string;
          avatarUrl?: string;
          leaderboardVisibility?: LeaderboardVisibility;
          gymScreenVisibility?: LeaderboardVisibility;
        } = {};
        if (input.displayName !== undefined) profileUpdates.displayName = input.displayName;
        if (input.avatarUrl !== undefined) profileUpdates.avatarUrl = input.avatarUrl;
        // Preserve each saved preference when it is omitted; the stricter app
        // ceiling is applied when rankings are read, not by rewriting choices.
        if (input.leaderboardVisibility !== undefined) {
          profileUpdates.leaderboardVisibility = input.leaderboardVisibility;
        }
        if (input.gymScreenVisibility !== undefined) {
          profileUpdates.gymScreenVisibility = input.gymScreenVisibility;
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
            leaderboardVisibility: dbSchema.userProfiles.leaderboardVisibility,
            gymScreenVisibility: dbSchema.userProfiles.gymScreenVisibility,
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
        // LEFT JOIN: a climber with no user_profiles row yet reads NULL even
        // though the column is NOT NULL, so fall back to the column default.
        leaderboardVisibility: row.leaderboardVisibility ?? 'public',
        gymScreenVisibility: row.gymScreenVisibility ?? 'public',
      };
    } catch (error) {
      // A GraphQLError here is already client-safe and intentional (the
      // USER_NOT_FOUND above) — let it through untouched.
      if (error instanceof GraphQLError) throw error;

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
  },

  /**
   * Save Aurora credentials for a board type
   */
  saveAuroraCredential: async (
    _: unknown,
    { input }: { input: { boardType: string; username: string; password: string } },
    ctx: ConnectionContext,
  ): Promise<AuroraCredentialStatus> => {
    requireAuthenticated(ctx);

    // Validate input
    validateInput(SaveAuroraCredentialInputSchema, input, 'input');

    try {
      return mapAuroraCredentialStatus(
        await saveAuroraCredential({
          userId: ctx.userId!,
          boardType: input.boardType as AuroraBoardName,
          username: input.username,
          password: input.password,
        }),
      );
    } catch (error) {
      // Surface the duplicate-link rejection as a client-safe GraphQLError so its
      // stable code survives Yoga's production error masking.
      if (error instanceof DuplicateBoardLinkError) {
        throw new GraphQLError(error.message, { extensions: { code: error.code } });
      }
      throw error;
    }
  },

  /**
   * "Sync now": queue an interactive sync of one linked board account, or join
   * the one already waiting. The control row is locked for the whole decision,
   * so two taps racing each other queue one run between them.
   */
  requestProviderSync: async (
    _: unknown,
    { boardType }: { boardType: string },
    ctx: ConnectionContext,
  ): Promise<ProviderSyncRequest> => {
    requireAuthenticated(ctx);
    validateInput(ProviderSyncBoardTypeSchema, boardType, 'boardType');
    await applyRateLimit(ctx, 5, 'requestProviderSync');
    const userId = ctx.userId!;
    const key = { userId, boardType };

    return db.transaction(async (tx) => {
      let control = await lockProviderSyncControl(tx, key);
      const [credential] = await tx
        .select({ syncStatus: dbSchema.auroraCredentials.syncStatus })
        .from(dbSchema.auroraCredentials)
        .where(and(eq(dbSchema.auroraCredentials.userId, userId), eq(dbSchema.auroraCredentials.boardType, boardType)));
      const syncable = credential && SYNCABLE_CREDENTIAL_STATUSES.includes(credential.syncStatus);
      if (syncable && !control) {
        // A credential linked before control rows existed. Create the row
        // without a new generation (concurrent taps land on one row), then lock it.
        await ensureProviderSyncControl(tx, key);
        control = await lockProviderSyncControl(tx, key);
      }
      if (!syncable || !control?.linked) {
        throw new GraphQLError('Link this board account before syncing it.', {
          extensions: { code: 'PROVIDER_NOT_LINKED' },
        });
      }
      const { linkGeneration } = control;

      const waiting = await coalesceInteractiveRun(tx, key);
      if (waiting) return { runId: waiting.runId, status: waiting.status, coalesced: true };

      const runId = await requestProviderSyncOn(tx, { ...key, linkGeneration, requestedBy: 'manual' });
      if (!runId) {
        throw new GraphQLError('Syncing this board from the app is not switched on yet.', {
          extensions: { code: 'PROVIDER_SYNC_UNAVAILABLE' },
        });
      }
      return { runId, status: 'queued', coalesced: false };
    });
  },

  /**
   * Delete Aurora credentials for a board type
   */
  deleteAuroraCredential: async (
    _: unknown,
    { boardType }: { boardType: string },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    // Aurora-only, matching saveAuroraCredential: a non-Aurora board has no
    // Aurora credential row to delete, and the cast below would otherwise claim
    // a type the value does not have.
    validateInput(AuroraBoardNameSchema, boardType, 'boardType');

    const result = await deleteAuroraCredential(ctx.userId!, boardType as AuroraBoardName);

    return result.success || result.localCleared;
  },

  /**
   * Delete the current user's account.
   * 1. Deletes draft climbs
   * 2. Optionally removes setter name from published climbs
   * 3. Deletes the user row (cascading all related data)
   */
  deleteAccount: async (
    _: unknown,
    { input }: { input: DeleteAccountInput },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    validateInput(DeleteAccountInputSchema, input, 'input');
    const ownerOrderMode = captureFixedSystemOwnerOrderMode();

    const userId = ctx.userId!;

    let deletionCommand: CapturedAccountDeletionCommand | undefined;
    try {
      const configuration = currentStoreAccountDeletionConfiguration();
      if (configuration.mode === 'reserved-staging') {
        deletionCommand = captureAccountDeletionCommand(configuration.authority, userId, randomUUID());
      }
    } catch {
      logStagedDeletionFailure('configuration');
      throw accountDeletionUnavailable();
    }

    let deletedWallIds: number[] = [];
    let previewBoardIds: number[] = [];
    try {
      await retryAccountDeletion(
        async () => {
          await db.transaction(async (tx) => {
            // This guard must be serving before migration 0250 can create its
            // archive. The migration's DDL takes ACCESS EXCLUSIVE on the live table;
            // holding ROW EXCLUSIVE here makes one operation wait for the other.
            // The archive lookup is a separate READ COMMITTED statement after the
            // lock, so it sees an archive created by a migration that committed
            // while this transaction waited. If the archive is still absent, this
            // transaction keeps the lock until deletion commits and prevents the
            // migration from archiving favorites for an account being removed.
            await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL READ COMMITTED`);
            // Staged: the shared authority gate and a manifest check before any
            // content, so a stale authority fails first. The gate never makes
            // another climber's command wait.
            const deletionExecution = deletionCommand
              ? await beginIdentityAccountDeletion(tx, deletionCommand)
              : undefined;
            let legacyProjection: LegacyDeletionProjection = 'none';
            if (!deletionExecution) {
              legacyProjection = await beginLegacyAccountDeletion(tx);
              await lockCooperativeFixedSystemOwnerTransaction(tx, ownerOrderMode);
            }
            const sprayWalls = await deleteAccountSprayWalls(tx, userId);
            deletedWallIds = sprayWalls.wallIds;
            let deletionSubject: ReservedDeletionSubject | undefined;
            if (deletionExecution) {
              deletionSubject = await lockReservedDeletionSubject(tx, deletionExecution.command);
              if (!deletionSubject) {
                // Already deleted and committed: report success and write nothing.
                previewBoardIds = [];
                return;
              }
            }
            await withdrawDeletedAccountContent(tx, userId);
            // Assigned, not accumulated, so a retried transaction cannot keep a stale list.
            previewBoardIds = [...sprayWalls.previewBoardIds, ...(await deleteAccountBoards(tx, userId))];
            await tx.execute(sql`LOCK TABLE public.user_favorites IN ROW EXCLUSIVE MODE`);
            const favoriteArchive = await executeFirstRow<{ present: boolean }>(
              tx,
              sql`SELECT to_regclass('public.user_favorites_dedup_backup_0194') IS NOT NULL AS present`,
            );
            if (favoriteArchive?.present) {
              // The archive intentionally has no users FK because it retains legacy
              // angle variants for offline clients. A deleted account can no longer
              // sync, so remove only its archived rows in this same transaction.
              await tx.execute(sql`DELETE FROM public.user_favorites_dedup_backup_0194 WHERE user_id = ${userId}`);
            }

            // Find this user's draft climbs first — the dependent-row cleanup below
            // needs the (boardType, uuid) pairs, and it must run before the drafts
            // themselves are deleted or the rows it targets would already be gone.
            const draftClimbs = await tx
              .select({ uuid: dbSchema.boardClimbs.uuid, boardType: dbSchema.boardClimbs.boardType })
              .from(dbSchema.boardClimbs)
              .where(and(eq(dbSchema.boardClimbs.userId, userId), eq(dbSchema.boardClimbs.isDraft, true)));

            // board_climb_stats/_history/board_beta_links have no FK back to
            // board_climbs (stats can legitimately arrive before their climb during
            // upstream sync), so deleting a draft here without also clearing these
            // strands an orphan row (issue #3943). Only the user's OWN drafts are
            // touched — published climbs survive account deletion with userId set
            // to null, and their stats must remain untouched.
            const draftsByBoardType = groupClimbUuidsByBoardType(draftClimbs);
            for (const [draftBoardType, uuids] of draftsByBoardType) {
              await deleteClimbDependentRows(tx, draftBoardType, uuids);
            }

            // Delete draft climbs created by this user
            await tx
              .delete(dbSchema.boardClimbs)
              .where(and(eq(dbSchema.boardClimbs.userId, userId), eq(dbSchema.boardClimbs.isDraft, true)));

            // Optionally remove setter name from published climbs
            if (input.removeSetterName) {
              await tx
                .update(dbSchema.boardClimbs)
                .set({ setterUsername: null })
                .where(and(eq(dbSchema.boardClimbs.userId, userId), eq(dbSchema.boardClimbs.isDraft, false)));
            }

            // Erase the account's PostHog person once this deletion commits. The
            // job rides this transaction (a savepoint, so a queue failure cannot
            // abort the deletion); the PostHog call happens later, with retries.
            // docs/analytics/analytics-consent.md, "Erasure".
            await enqueuePosthogPersonDeletion(tx, { distinctId: userId, reason: 'account_deleted' });

            // The users delete cascades into every partner app this account
            // registered, and from each app into its climbers' connections, consent
            // screens and tokens. Take those locks first, in the partner lock order,
            // as app deletion does, so the cascade cannot cross a climber's consent
            // answer, refresh or Disconnect. This account's own row is already
            // locked FOR UPDATE (withdrawDeletedAccountContent).
            await lockOwnedAppsForDeletion(tx as unknown as Parameters<typeof lockOwnedAppsForDeletion>[0], userId);

            // Delete the user row — all related tables with onDelete: cascade
            // will be cleaned up automatically by the database.
            // boardClimbs.userId has onDelete: 'set null', so published climbs
            // will have their userId set to null (preserved).
            if (deletionExecution) await deleteIdentityAccount(tx, deletionExecution);
            else {
              await tx.delete(dbSchema.users).where(eq(dbSchema.users.id, userId));
              // Between `auth-authority prepare` and `activate`: no plaintext
              // address of this account may stay in the projection.
              if (legacyProjection === 'prepared') await releasePreparedAccountEmails(tx, userId);
            }

            // logbook_changes has no users FK, so the cascade leaves it alone, and
            // the cascaded tick deletes just wrote one row per tick naming this
            // account. This must follow the users delete: run earlier, those rows
            // would be written after it and survive. It stays ahead of the manifest
            // below because a heavy climber's purge is a long statement too.
            await tx.delete(dbSchema.logbookChanges).where(eq(dbSchema.logbookChanges.userId, userId));

            // After the cascade, the longest statement here, so the short limits
            // cover the bookkeeping only.
            if (deletionExecution && deletionSubject) {
              await recordIdentityAccountDeletion(tx, deletionExecution, deletionSubject);
            }
          });
        },
        { alsoRetry: PARTNER_APP_LOCK_BUSY },
      );
    } catch (error) {
      if (!deletionCommand) {
        // A projection refusal (enforced manifest between `activate` and the staged
        // redeploy, or an inconsistent prepared one) is operator state: log its code
        // and show the climber the same reply as a staged refusal. Every other legacy
        // failure keeps its existing contract.
        if (!(error instanceof CurrentStoreFoundationError)) throw error;
        logger.error('[deleteAccount] Legacy account deletion refused', { failureCode: error.code });
        throw accountDeletionUnavailable();
      }
      logStagedDeletionFailure(stagedDeletionFailureCode(error));
      // Keep the existing deadlock-only retry in control of the original error.
      // Staged foundation/driver failures must not expose SQL or retained causes.
      if (error instanceof GraphQLError && error.extensions.code === 'ACCOUNT_DELETE_RETRY_REQUIRED') {
        throw error;
      }
      throw accountDeletionUnavailable();
    }

    // Kiosks showing one of the account's boards keep their last snapshot until
    // something wakes them: the boards are gone, so send each one a tombstone.
    for (const boardId of previewBoardIds) {
      try {
        await publishBoardQueuePreviewTombstoneForBoard(boardId);
      } catch (error) {
        logger.error('[deleteAccount] board queue preview tombstone failed after account deletion', {
          boardId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    // Only committed tombstones may erase bytes. Failed erasure remains durable
    // work in photos_purged_at and the scheduler retries it without retention.
    if (deletedWallIds.length > 0) {
      try {
        await purgeDeletedSprayWallPhotos({ wallIds: deletedWallIds });
      } catch (error) {
        logger.warn('Account deleted; spray photo purge remains pending', { wallIds: deletedWallIds, error });
      }
    }

    return true;
  },
};
