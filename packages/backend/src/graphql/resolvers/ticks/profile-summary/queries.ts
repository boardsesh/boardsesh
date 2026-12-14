import { buildProfileSummary, climbKeyOf } from '@boardsesh/profile-stats';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  ProfileSummary as ProfileSummaryResponse,
  QueryProfileSummaryArgs,
} from '@boardsesh/shared-schema/generated';
import { ProfileSummaryInputSchema } from '../../../../validation/schemas';
import { validateInput } from '../../shared/helpers';
import { featuredSends } from './featured-sends';
import { toProfileSummaryResponse } from './response';
import { selectProfileTickFacts } from './tick-facts';
import { loadTopSendArt } from './top-send-art';

export const profileSummaryQueries = {
  /**
   * The Profile tab for one scope (epic #8682): every number on it, built by
   * `buildProfileSummary` from one select of the climber's visible ticks.
   *
   * Public like `userTicks` and `userProfileStats`, and private the same way:
   * the select applies their per-tick rules, so a private account shows a
   * stranger only the ticks its owner made public (often none, an empty
   * summary) rather than an error. `hasImportedTicks` and recap session ids are
   * the owner's alone.
   */
  profileSummary: async (
    _: unknown,
    { userId, input }: QueryProfileSummaryArgs,
    ctx?: ConnectionContext,
  ): Promise<ProfileSummaryResponse> => {
    const scope = validateInput(ProfileSummaryInputSchema, input, 'input');
    // Readable without signing in, so an absent context is an ANONYMOUS reader.
    const viewerUserId = ctx?.isAuthenticated ? (ctx.userId ?? null) : null;
    const isOwner = viewerUserId !== null && viewerUserId === userId;

    const rows = userId.trim() === '' ? [] : await selectProfileTickFacts(userId, viewerUserId);
    const facts = rows.map((row) => row.fact);
    const summary = buildProfileSummary({
      facts,
      scope,
      timeZone: scope.timeZone,
      now: Date.now(),
      perspective: isOwner ? 'self' : 'other',
    });

    const hiddenClimbKeys = new Set(rows.filter((row) => row.climbIsHidden).map((row) => climbKeyOf(row.fact)));
    const featured = featuredSends(summary, facts, hiddenClimbKeys);
    const shown = featured.recapTopSend ? [...featured.topSends, featured.recapTopSend] : featured.topSends;
    const art = await loadTopSendArt(userId, shown, rows);
    return toProfileSummaryResponse(summary, { isOwner, featured, art });
  },
};
