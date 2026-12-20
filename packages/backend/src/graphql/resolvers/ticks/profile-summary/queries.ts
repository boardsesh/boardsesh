import { climbKeyOf } from '@boardsesh/profile-stats';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  ProfileSummary as ProfileSummaryResponse,
  QueryProfileSummaryArgs,
} from '@boardsesh/shared-schema/generated';
import { ProfileSummaryInputSchema } from '../../../../validation/schemas';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { featuredSends } from './featured-sends';
import { toProfileSummaryResponse } from './response';
import { summarizeProfileFacts } from './summarize';
import { hasImportedTicks, selectProfileTickFacts } from './tick-facts';
import { loadTopSendArt } from './top-send-art';

/**
 * Summaries per minute for one signed-in reader, or one IP when anonymous.
 * Each call reads and buckets a whole logbook (`PROFILE_SUMMARY_MAX_TICKS` says
 * what the largest costs), and the bucketing runs on the event loop. Each
 * alias in a request counts on its own, so a document repeating the field
 * cannot multiply that cost. A climber flipping months still gets a new
 * summary every two seconds.
 */
export const PROFILE_SUMMARY_RATE_LIMIT = 30;

export const profileSummaryQueries = {
  /**
   * The Profile tab for one scope (epic #8682): every number on it, built by
   * `buildProfileSummary` from one select of the climber's visible ticks.
   *
   * Public like `userTicks` and `userProfileStats`, and private the same way:
   * the select applies their per-tick rules, so a private account shows a
   * stranger only the ticks its owner made public (often none, an empty
   * summary) rather than an error. `hasImportedTicks` and recap session ids are
   * the owner's alone. A year request also carries the year recap, built from
   * the same ticks, so it cannot disagree with the year on screen.
   */
  profileSummary: async (
    _: unknown,
    { userId, input }: QueryProfileSummaryArgs,
    ctx?: ConnectionContext,
  ): Promise<ProfileSummaryResponse> => {
    // A real request always carries a context; direct calls in tests pass none.
    if (ctx) {
      await applyRateLimit(ctx, PROFILE_SUMMARY_RATE_LIMIT, 'profileSummary');
    }
    const scope = validateInput(ProfileSummaryInputSchema, input, 'input');
    // Readable without signing in, so an absent context is an ANONYMOUS reader.
    const viewerUserId = ctx?.isAuthenticated ? (ctx.userId ?? null) : null;
    const isOwner = viewerUserId !== null && viewerUserId === userId;

    const rows = userId.trim() === '' ? [] : await selectProfileTickFacts(userId, viewerUserId);
    const facts = rows.map((row) => row.fact);
    const summary = summarizeProfileFacts(facts, scope, isOwner);

    const hiddenClimbKeys = new Set(rows.filter((row) => row.climbIsHidden).map((row) => climbKeyOf(row.fact)));
    const featured = featuredSends(summary, facts, hiddenClimbKeys);
    const shown = [
      ...featured.topSends,
      ...(featured.recapTopSend ? [featured.recapTopSend] : []),
      ...featured.yearTopSends,
    ];
    const art = await loadTopSendArt(userId, shown, rows);
    // The owner's alone, and about the whole account: never the scope's own totals.
    const imported = isOwner ? await hasImportedTicks(userId) : null;
    return toProfileSummaryResponse(summary, { isOwner, hasImportedTicks: imported, featured, art });
  },
};
