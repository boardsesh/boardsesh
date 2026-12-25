import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ContributionHistoryPage } from '@boardsesh/shared-schema/generated';
import { isContributionPointsShownTo } from '../../../services/contribution-points/read-flag';
import { applyRateLimit } from '../shared/helpers';
import { readContributionHistory } from './history';
import { readContributionStanding, type OwnContributionStanding } from './standing';

/**
 * "Your points" (#8409; docs/product/contribution-points.md). Both reads serve the signed-in climber
 * only: there is no user argument, so nobody reads another climber's points
 * or history. Signed out, or while the `contribution-points` flag is off for
 * the service or for this climber (`isContributionPointsShownTo`), both answer
 * null. The per-person answer matters during QA, when the service-wide answer
 * is on for everyone: a climber outside the tester list gets no standing, so
 * the app shows them no "Your points" row, and their referral card says
 * points aren't available, as the dashboard's `contributorPoints` does.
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
  ): Promise<OwnContributionStanding | null> => {
    if (!ctx.isAuthenticated || !ctx.userId) {
      return null;
    }
    await applyRateLimit(ctx, STANDING_RATE_LIMIT, 'myContributionStanding');
    if (!(await isContributionPointsShownTo(ctx.userId))) {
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
    if (!(await isContributionPointsShownTo(ctx.userId))) {
      return null;
    }
    return readContributionHistory(ctx.userId, first, after);
  },
};
