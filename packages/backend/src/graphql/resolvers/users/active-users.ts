import { GraphQLError } from 'graphql';
import type { ActiveUsersSnapshotResult, ConnectionContext, UserActivityPurgeResult } from '@boardsesh/shared-schema';
import {
  InvalidSnapshotDayError,
  purgeExpiredUserActivity,
  snapshotActiveUsers,
} from '../../../services/active-users-snapshot';
import { clearDetailNotAllowed, purgeOldWatches } from '../../../services/hosted-beta/watches';
import { logger } from '../../../utils/logger';

/** Same gate as the other scheduler-driven mutations: HTTP cron bearer only. */
function requireCronAuthentication(ctx: ConnectionContext): void {
  if (ctx.transport !== 'http' || !ctx.isCronAuthenticated) {
    throw new GraphQLError('Cron authentication required', {
      extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
    });
  }
}

/**
 * The scheduler's `snapshot-active-users` and `purge-user-activity` jobs
 * (packages/scheduler) are the only callers. See docs/analytics/analytics-consent.md.
 */
export const activeUsersMutations = {
  snapshotActiveUsers: async (
    _: unknown,
    { day }: { day?: string | null },
    ctx: ConnectionContext,
  ): Promise<ActiveUsersSnapshotResult> => {
    requireCronAuthentication(ctx);
    try {
      return await snapshotActiveUsers({ day });
    } catch (error) {
      if (error instanceof InvalidSnapshotDayError) {
        throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
      }
      throw error;
    }
  },

  purgeExpiredUserActivity: async (
    _: unknown,
    _args: unknown,
    ctx: ConnectionContext,
  ): Promise<UserActivityPurgeResult> => {
    requireCronAuthentication(ctx);
    const purge = await purgeExpiredUserActivity();
    // The other rows that say what somebody did and when. The answer counts the first kind only.
    const watchesDeleted = await purgeOldWatches();
    const detailsCleared = await clearDetailNotAllowed();
    logger.info('[HostedBeta] Purged old watches', { watchesDeleted, detailsCleared });
    return purge;
  },
};
