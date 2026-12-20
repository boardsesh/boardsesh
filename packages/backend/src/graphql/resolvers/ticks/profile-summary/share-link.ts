import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  MutationCreateProfileRecapShareLinkArgs,
  ProfileRecapShareLink,
} from '@boardsesh/shared-schema/generated';
import { ProfileSummaryInputSchema } from '../../../../validation/schemas';
import { applyRateLimit, requireAuthenticated, validateInput } from '../../shared/helpers';
import { canonicalTimeZone, isRecapMonthOpen } from '../../../../services/og-family/profile-recap-model';
import { isRecapYearOpen } from '../../../../services/og-family/profile-year-recap-model';
import { createProfileRecapLink, type ProfileRecapSpan } from '../../../../services/og-family/profile-recap-link';
import { logger } from '../../../../utils/logger';

/** A share sheet asks once per tap; twenty a minute is far past any thumb. */
const RATE_LIMIT_SHARE_LINK = 20;

function badInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

export const profileRecapShareMutations = {
  /**
   * A 24-hour link to the caller's own recap image (`/og/profile-recap`) for
   * one month or one year, which opens even when their profile is private.
   * Only ever for the signed-in climber: there is no userId argument, so no
   * one can mint another's.
   */
  createProfileRecapShareLink: async (
    _: unknown,
    { input }: MutationCreateProfileRecapShareLinkArgs,
    ctx: ConnectionContext,
  ): Promise<ProfileRecapShareLink> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, RATE_LIMIT_SHARE_LINK, 'createProfileRecapShareLink');
    const userId = ctx.userId!;

    const { month, year, timeZone: rawTimeZone, boardType: rawBoardType } = input;
    const hasMonth = month !== null && month !== undefined;
    const hasYear = year !== null && year !== undefined;
    if (hasMonth === hasYear) {
      throw badInput('Ask for a month or a year.');
    }
    // The values the card route accepts, read the way `profileSummary` reads them.
    const scope = validateInput(
      ProfileSummaryInputSchema,
      {
        ...(hasYear ? { period: 'year', year } : { period: 'month', month }),
        timeZone: rawTimeZone,
        boardType: rawBoardType,
      },
      'input',
    );
    const timeZone = canonicalTimeZone(scope.timeZone);
    const now = Date.now();
    let span: ProfileRecapSpan;
    if (hasYear) {
      const recapYear = scope.year!;
      if (!isRecapYearOpen(recapYear, timeZone, now)) {
        throw badInput('That year has no recap yet.');
      }
      span = { year: recapYear };
    } else {
      const recapMonth = scope.month!;
      if (!isRecapMonthOpen(recapMonth, timeZone, now)) {
        throw badInput('That month has no recap yet.');
      }
      span = { month: recapMonth };
    }

    const link = createProfileRecapLink({ userId, ...span, timeZone, boardType: scope.boardType ?? null });
    if (!link) {
      logger.error('[profile-recap] NEXTAUTH_SECRET is not set; cannot sign a recap share link');
      throw new GraphQLError('Sharing is unavailable right now. Try again in a minute.', {
        extensions: { code: 'SERVICE_UNAVAILABLE' },
      });
    }
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  },
};
