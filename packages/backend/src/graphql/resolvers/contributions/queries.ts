import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ContributionHistoryPage, ContributionStanding } from '@boardsesh/shared-schema/generated';
import { isContributionPointsReadEnabled } from '../../../services/contribution-points/read-flag';
import { applyRateLimit } from '../shared/helpers';
import { readContributionHistory } from './history';
import { readContributionStanding } from './standing';

/**
 * "Your points" (#8409; docs/product/contribution-points.md). Both reads serve the signed-in climber
 * only: there is no user argument, so nobody reads another climber's points
 * or history. Signed out, or while the `contribution-points` server flag is
 * off, both answer null.
 */

/** Opening the screen asks once; pull to refresh asks again. */
const STANDING_RATE_LIMIT = 30;
/** One page per end-reach of the list. */
const HISTORY_RATE_LIMIT = 60;

export const contributionQueries = {
  myContributionStanding: async (
    _: unknown,
    __: unknown,
    ctx: ConnectionContext,
  ): Promise<ContributionStanding | null> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }
    await applyRateLimit(ctx, STANDING_RATE_LIMIT, 'myContributionStanding');
    if (!(await isContributionPointsReadEnabled())) {
      return null;
    }
    return readContributionStanding(ctx.userId);
  },

  myContributionHistory: async (
    _: unknown,
    { first, after }: { first?: number | null; after?: string | null },
    ctx: ConnectionContext,
  ): Promise<ContributionHistoryPage | null> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }
    await applyRateLimit(ctx, HISTORY_RATE_LIMIT, 'myContributionHistory');
    if (!(await isContributionPointsReadEnabled())) {
      return null;
    }
    return readContributionHistory(ctx.userId, first, after);
  },
};
