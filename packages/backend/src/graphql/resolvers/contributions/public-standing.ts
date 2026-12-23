import { GraphQLError } from 'graphql';
import { and, eq, inArray, notExists } from 'drizzle-orm';
import { displayedTotals, rungFor } from '@boardsesh/contribution-points';
import { contributionTotals, userProfiles } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ContributionStanding, PublicContributionStanding } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { batchedLookup, type PendingLookups } from '../../../services/batched-lookup';
import {
  isPublicStandingServiceOn,
  isPublicStandingViewerKnownHidden,
  readPublicStandingServiceState,
  startPublicStandingAnswers,
  type PublicStandingServiceState,
} from '../../../services/contribution-points/read-flag';
import { userActivityVisibilityCondition } from '../../../services/privacy';
import { logger } from '../../../utils/logger';
import { RedisDeadlineError, withRedisDeadline } from '../../../utils/redis-rate-limiter';
import { applyRateLimit } from '../shared/helpers';
import { countedReferralSignupsByUser } from './referral-floor';

/**
 * `PublicUserProfile.contributionStanding` (#8409; docs/product/contribution-points.md,
 * "Public rung"): another climber's rung and lifetime points, nothing else.
 * Null unless every one of these holds:
 *
 * - the flags: `contribution-points` and `contribution-points-public` on for
 *   the service and, until launch, `contribution-points` on for the viewer
 *   and the owner (`startPublicStandingAnswers`). Launch is the flag
 *   `contribution-points-public-signed-out` on while the launch probe says
 *   `contribution-points` is a plain 100% condition
 *   (`readPublicStandingServiceState`). A signed-out viewer needs
 *   `contribution-points-public-signed-out` itself;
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
 * request is read with one totals query and one referral count query
 * (`batchedLookup`). The caller has already checked the whole-service answers
 * and the viewer (`readPublicStandingsForRequest`), so while either answer is
 * off, or for a viewer known not to be shown, neither query runs. Otherwise,
 * before launch, the viewer's flag and, for a batch of up to 5 owners (a
 * profile), the owners' flags are asked while both queries run, so the rung
 * is there on first open; a longer list reads its owners' answers from the
 * cache, so it never waits on PostHog per owner. After launch no person is
 * asked. On cold caches the worst case is the service answers (up to 1.5 s),
 * then the rate-limit token (up to 100 ms), then the longer of the person
 * answers (up to 1.5 s) and the two queries. Your own profile read through
 * this type follows the same rules.
 */
async function readPublicContributionStandings(
  viewerUserId: string | null,
  ownerUserIds: readonly string[],
  serviceState: Exclude<PublicStandingServiceState, 'off'>,
): Promise<ReadonlyMap<string, PublicContributionStanding>> {
  const standings = new Map<string, PublicContributionStanding>();
  if (ownerUserIds.length === 0) {
    return standings;
  }
  const flagAnswers = startPublicStandingAnswers(viewerUserId, ownerUserIds, serviceState);
  // The counted signups need nothing from the totals: rows for owners with no
  // totals, or hidden from this viewer, are never read.
  const [viewerShown, storedTotals, countedSignups] = await Promise.all([
    flagAnswers.viewerShown,
    db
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
      ),
    countedReferralSignupsByUser([...ownerUserIds]),
  ]);
  if (!viewerShown) {
    return standings;
  }
  const onRung = new Map<string, PublicContributionStanding>();
  for (const { userId, ...totals } of storedTotals) {
    const shown = displayedTotals(totals, countedSignups.get(userId) ?? 0);
    const { rung } = rungFor(shown.lifetimePoints);
    if (rung !== null) {
      onRung.set(userId, { rung, lifetimePoints: shown.lifetimePoints });
    }
  }
  const ownersShown = await flagAnswers.ownersShown([...onRung.keys()]);
  for (const [userId, standing] of onRung) {
    if (ownersShown.has(userId)) {
      standings.set(userId, standing);
    }
  }
  return standings;
}

/**
 * One batch costs one token, so a profile and a 50-row follower page cost
 * the same. The queries that return profiles (`publicProfile`, the follower
 * lists) have no limit of their own, so this is the limit on the points read.
 */
const PUBLIC_STANDING_RATE_LIMIT = 60;

/**
 * Take this batch's token. `publicProfile` and the follower lists use no
 * Redis of their own, so the Redis tier is bounded (`withRedisDeadline`,
 * 100 ms): a paused or slow Redis must not hold the profile. A timed-out
 * Redis tier reads as allowed; the in-memory tier has already counted the
 * request, as `applyRateLimit` runs it before its first await. Throws the
 * `RATE_LIMITED` error over the limit.
 */
async function takePublicStandingToken(ctx: ConnectionContext): Promise<void> {
  try {
    await withRedisDeadline(applyRateLimit(ctx, PUBLIC_STANDING_RATE_LIMIT, 'publicContributionStanding'));
  } catch (error) {
    if (!(error instanceof RedisDeadlineError)) {
      throw error;
    }
    logger.warn('[ContributionPoints] public standing rate limit: Redis did not answer in time; allowing');
  }
}

/**
 * The batch behind the field: gated, rate limited, and failing closed. While
 * either whole-service answer is off (`contribution-points-public` is held off
 * until the ladder is calibrated) the batch answers empty before it takes a
 * rate-limit token or runs a query, so a client that selects the field early
 * costs no Redis call and no totals query. So does a viewer known not to be
 * shown before launch: a signed-out one while
 * `contribution-points-public-signed-out` is off, or one the cache knows is
 * no tester (`isPublicStandingViewerKnownHidden`). The three whole-service
 * answers and the launch probe are read at boot and re-read every 30 s
 * (`startContributionPointsFlagRefresh`), half their 60 s cache, so after
 * boot the batch does not wait on PostHog for them. A rate limit, a timed-out
 * query or an exhausted pool reads as "no standing" (an empty map), as the
 * flags do, so the profile or list that selected the field still loads: the
 * mobile client throws on any `errors` entry.
 */
async function readPublicStandingsForRequest(
  ctx: ConnectionContext,
  viewerUserId: string | null,
  ownerUserIds: readonly string[],
): Promise<ReadonlyMap<string, PublicContributionStanding>> {
  try {
    const serviceState = await readPublicStandingServiceState();
    if (serviceState === 'off' || isPublicStandingViewerKnownHidden(viewerUserId, serviceState)) {
      return new Map();
    }
    await takePublicStandingToken(ctx);
    return await readPublicContributionStandings(viewerUserId, ownerUserIds, serviceState);
  } catch (error) {
    if (!(error instanceof GraphQLError && error.extensions.code === 'RATE_LIMITED')) {
      logger.error('[ContributionPoints] public standing read failed; answering null', { error });
    }
    return new Map();
  }
}

// Keyed by request and viewer: the answer depends on who asks (their flag, and
// whether they may see the owner's activity), and each request pays its own
// rate-limit token. Nothing outlives the batch.
const pendingPublicStandings: PendingLookups<ReadonlyMap<string, PublicContributionStanding>> = new Map();

/** One owner's public standing, batched with every sibling asking in this pass of the same request. */
export async function loadPublicContributionStanding(
  ctx: ConnectionContext,
  ownerUserId: string,
): Promise<PublicContributionStanding | null> {
  const viewerUserId = ctx.isAuthenticated && ctx.userId ? ctx.userId : null;
  const standings = await batchedLookup(
    pendingPublicStandings,
    `${ctx.connectionId}:viewer:${viewerUserId ?? ''}`,
    [ownerUserId],
    (ownerUserIds) => readPublicStandingsForRequest(ctx, viewerUserId, ownerUserIds),
  );
  return standings.get(ownerUserId) ?? null;
}

/** `PublicUserProfile` field resolvers. */
export const publicContributionStandingFields = {
  contributionStanding: (
    profile: { id: string },
    _: unknown,
    ctx: ConnectionContext,
  ): Promise<PublicContributionStanding | null> => loadPublicContributionStanding(ctx, profile.id),
};

/**
 * Whether another climber's profile would show this signed-in climber's rung,
 * leaving out any one viewer's flag: `contribution-points-public` on for the
 * service, a public account and a rung. Their own `contribution-points`
 * answer is on: `myContributionStanding` answered only because it is. Never
 * throws; a failed read is false.
 */
async function isOwnStandingShownOnProfile(userId: string): Promise<boolean> {
  try {
    const [serviceOn, [profile]] = await Promise.all([
      isPublicStandingServiceOn(),
      db
        .select({ isPrivate: userProfiles.isPrivate })
        .from(userProfiles)
        .where(eq(userProfiles.userId, userId))
        .limit(1),
    ]);
    return serviceOn && profile?.isPrivate !== true;
  } catch (error) {
    logger.error('[ContributionPoints] shownOnProfile read failed; answering false', { error });
    return false;
  }
}

/**
 * `ContributionStanding` field resolvers. `shownOnProfile` is read only when
 * a query selects it, so `myContributionStanding` pays nothing for it otherwise.
 */
export const contributionStandingFields = {
  shownOnProfile: async (
    standing: Pick<ContributionStanding, 'rung'>,
    _: unknown,
    ctx: ConnectionContext,
  ): Promise<boolean> =>
    typeof standing.rung === 'number' && !!ctx.userId && (await isOwnStandingShownOnProfile(ctx.userId)),
};
