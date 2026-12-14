import type { ProfileRecap, ProfileSummary, ProfileTopSend, ProfileTotals } from '@boardsesh/profile-stats';
import type {
  ProfileRecap as ProfileRecapResponse,
  ProfileSummary as ProfileSummaryResponse,
  ProfileSummaryTotals as ProfileTotalsResponse,
  ProfileTopSend as ProfileTopSendResponse,
} from '@boardsesh/shared-schema/generated';
import { artFor, type TopSendArt } from './top-send-art';
import type { FeaturedSends } from './featured-sends';

type ResponseContext = {
  /** The viewer is the profile's owner. */
  isOwner: boolean;
  /** Owner only: any tick in the whole logbook came from another app. Null for everyone else. */
  hasImportedTicks: boolean | null;
  featured: FeaturedSends;
  art: ReadonlyMap<string, TopSendArt>;
};

function totalsFor(totals: ProfileTotals, hasImportedTicks: boolean | null): ProfileTotalsResponse {
  // Whether a climber imported their logbook is theirs to know: it says which
  // other apps they use, and nothing on someone else's profile needs it. It is
  // the account's answer, not the scope's: the builders' own flag only sees the
  // ticks in scope, so an empty month would read as "nothing imported".
  return { ...totals, hasImportedTicks };
}

function topSendFor(send: ProfileTopSend, art: ReadonlyMap<string, TopSendArt>): ProfileTopSendResponse {
  return { ...send, ...artFor(art, send) };
}

/**
 * A recap session's key is `session:<board_sessions.id>` or `day:<date>`. A
 * session id is its invite link, and `userTicks` hands it back only to the
 * tick's own climber, so anybody else gets an opaque key that is still stable
 * and unique within the response.
 */
function recapFor(recap: ProfileRecap, context: ResponseContext): ProfileRecapResponse {
  const { isOwner, featured, art } = context;
  return {
    ...recap,
    totals: totalsFor(recap.totals, context.hasImportedTicks),
    topSend: featured.recapTopSend ? topSendFor(featured.recapTopSend, art) : null,
    sessions: recap.sessions.map((session, index) => ({
      ...session,
      key: isOwner || session.key.startsWith('day:') ? session.key : `session-${index + 1}`,
    })),
  };
}

/** The builders' summary as the `ProfileSummary` GraphQL type. */
export function toProfileSummaryResponse(summary: ProfileSummary, context: ResponseContext): ProfileSummaryResponse {
  return {
    ...summary,
    totals: totalsFor(summary.totals, context.hasImportedTicks),
    topSends: context.featured.topSends.map((send) => topSendFor(send, context.art)),
    recap: summary.recap ? recapFor(summary.recap, context) : null,
  };
}
