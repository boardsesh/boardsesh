import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  MutationCreateProfileRecapShareLinkArgs,
  ProfileRecapShareLink,
} from '@boardsesh/shared-schema/generated';
import { ProfileSummaryInputSchema } from '../../../../validation/schemas';
import { applyRateLimit, requireAuthenticated, validateInput } from '../../shared/helpers';
import { canonicalTimeZone, isRecapMonthOpen } from '../../../../services/og-family/profile-recap-model';
import { createProfileRecapLink } from '../../../../services/og-family/profile-recap-link';
import { logger } from '../../../../utils/logger';

/** A share sheet asks once per tap; twenty a minute is far past any thumb. */
const RATE_LIMIT_SHARE_LINK = 20;

export const profileRecapShareMutations = {
  /**
   * A 24-hour link to the caller's own recap image (`/og/profile-recap`), which
   * opens even when their profile is private. Only ever for the signed-in
   * climber: there is no userId argument, so no one can mint another's.
   */
  createProfileRecapShareLink: async (
    _: unknown,
    { input }: MutationCreateProfileRecapShareLinkArgs,
    ctx: ConnectionContext,
  ): Promise<ProfileRecapShareLink> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, RATE_LIMIT_SHARE_LINK, 'createProfileRecapShareLink');
    const userId = ctx.userId!;

    // The values the card route accepts, read the way `profileSummary` reads them.
    const scope = validateInput(ProfileSummaryInputSchema, { period: 'month', ...input }, 'input');
    const month = scope.month!;
    const timeZone = canonicalTimeZone(scope.timeZone);
    if (!isRecapMonthOpen(month, timeZone, Date.now())) {
      throw new GraphQLError('That month has no recap yet.', { extensions: { code: 'BAD_USER_INPUT' } });
    }

    const link = createProfileRecapLink({ userId, month, timeZone, boardType: scope.boardType ?? null });
    if (!link) {
      logger.error('[profile-recap] NEXTAUTH_SECRET is not set; cannot sign a recap share link');
      throw new GraphQLError('Sharing is unavailable right now. Try again in a minute.', {
        extensions: { code: 'SERVICE_UNAVAILABLE' },
      });
    }
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  },
};
