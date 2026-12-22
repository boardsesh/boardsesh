import { and, eq, inArray, notExists } from 'drizzle-orm';
import { displayedTotals, rungFor } from '@boardsesh/contribution-points';
import { contributionTotals, userProfiles } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { PublicContributionStanding } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { batchedLookup, type PendingLookups } from '../../../services/batched-lookup';
import {
  isContributionStandingPublic,
  isContributionStandingPublicTo,
} from '../../../services/contribution-points/read-flag';
import { userActivityVisibilityCondition } from '../../../services/privacy';
import { countedReferralSignupsByUser } from './referral-floor';

/**
 * `PublicUserProfile.contributionStanding` (#8409; docs/product/contribution-points.md,
 * "Public rung"): another climber's rung and lifetime points, nothing else.
 * Null unless every one of these holds:
 *
 * - the flags (`isContributionStandingPublic`): `contribution-points` and
 *   `contribution-points-public` on for the service, `contribution-points` on
 *   for the owner and for the viewer (signed out passes);
 * - the owner's account is public. A private account shows no rung even to an
 *   approved follower, as leaderboards will leave it out (#8415);
 * - the viewer may see the owner's activity (`userActivityVisibilityCondition`,
 *   the profile's own check), so the field never shows where the profile
 *   withholds the climber's activity;
 * - the owner is on a rung. "First rung at 25 points" on someone else's page
 *   would read as a put-down.
 *
 * The totals go through the referral display floor (`displayedTotals` with
 * the counted signups), exactly as `readContributionStanding` does: below 5
 * counted signups community points are left out of the total and so the rung.
 *
 * Batched: every profile of a list resolving in the same pass for the same
 * viewer is read with one totals query and one referral count query
 * (`batchedLookup`), and PostHog is asked only about owners who passed both.
 * Your own profile read through this type follows the same rules.
 */
export async function readPublicContributionStandings(
  viewerUserId: string | null,
  ownerUserIds: readonly string[],
): Promise<ReadonlyMap<string, PublicContributionStanding>> {
  const standings = new Map<string, PublicContributionStanding>();
  if (ownerUserIds.length === 0 || !(await isContributionStandingPublicTo(viewerUserId))) {
    return standings;
  }
  const storedTotals = await db
    .select({
      userId: contributionTotals.userId,
      lifetimePoints: contributionTotals.lifetimePoints,
      climbingPoints: contributionTotals.climbingPoints,
      settingPoints: contributionTotals.settingPoints,
      helpPoints: contributionTotals.helpPoints,
      communityPoints: contributionTotals.communityPoints,
    })
    .from(contributionTotals)
    .where(
      and(
        inArray(contributionTotals.userId, [...ownerUserIds]),
        notExists(
          db
            .select({ userId: userProfiles.userId })
            .from(userProfiles)
            .where(and(eq(userProfiles.userId, contributionTotals.userId), eq(userProfiles.isPrivate, true))),
        ),
        userActivityVisibilityCondition(contributionTotals.userId, viewerUserId),
      ),
    );
  const countedSignups = await countedReferralSignupsByUser(storedTotals.map((totals) => totals.userId));
  const onRung = storedTotals.flatMap(({ userId, ...totals }) => {
    const shown = displayedTotals(totals, countedSignups.get(userId) ?? 0);
    const { rung } = rungFor(shown.lifetimePoints);
    return rung === null ? [] : [{ userId, standing: { rung, lifetimePoints: shown.lifetimePoints } }];
  });
  const flagsAllow = await Promise.all(onRung.map(({ userId }) => isContributionStandingPublic(viewerUserId, userId)));
  onRung.forEach(({ userId, standing }, index) => {
    if (flagsAllow[index]) {
      standings.set(userId, standing);
    }
  });
  return standings;
}

// Keyed by viewer: the answer depends on who asks (their flag, and whether
// they may see the owner's activity). Nothing outlives the batch.
const pendingPublicStandings: PendingLookups<ReadonlyMap<string, PublicContributionStanding>> = new Map();

/** One owner's public standing, batched with every sibling asking for the same viewer in this pass. */
export async function loadPublicContributionStanding(
  viewerUserId: string | null,
  ownerUserId: string,
): Promise<PublicContributionStanding | null> {
  const standings = await batchedLookup(
    pendingPublicStandings,
    `viewer:${viewerUserId ?? ''}`,
    [ownerUserId],
    (ownerUserIds) => readPublicContributionStandings(viewerUserId, ownerUserIds),
  );
  return standings.get(ownerUserId) ?? null;
}

/**
 * `PublicUserProfile` field resolvers. No rate limit of its own: it rides the
 * query that returned the profile (`publicProfile`, follower lists, search).
 */
export const publicContributionStandingFields = {
  contributionStanding: (
    profile: { id: string },
    _: unknown,
    ctx: ConnectionContext,
  ): Promise<PublicContributionStanding | null> =>
    loadPublicContributionStanding(ctx.isAuthenticated && ctx.userId ? ctx.userId : null, profile.id),
};
