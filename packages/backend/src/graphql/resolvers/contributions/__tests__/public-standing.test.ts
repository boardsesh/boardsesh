/**
 * Who sees `PublicUserProfile.contributionStanding` against the real test
 * Postgres (#8409, docs/product/contribution-points.md "Public rung"):
 * another climber's rung and lifetime points, and
 * `ContributionStanding.shownOnProfile` on the climber's own standing. What a
 * read waits on and costs is in public-standing-costs.test.ts.
 *
 * - A private account shows nothing, even to an approved follower or itself.
 * - A block, either way round, hides the rung between the two climbers only.
 * - Below the first rung shows nothing.
 * - Below 5 counted signups community points are left out of the total and the rung.
 * - Excluded referrals are not counted signups.
 * - Every flag in the rule closes it: the service, `contribution-points-public`,
 *   the owner's and the viewer's person answers. A signed-out viewer has no
 *   person answer: `contribution-points-public-signed-out` decides for them.
 * - Person answers always apply: with every whole-service flag on, an owner
 *   whose own answer is off (cached or not) shows no rung, signed in or out.
 * - The type has the rung and the lifetime total, nothing else.
 */
import { describe, expect, it, vi } from 'vite-plus/test';
import { inArray } from 'drizzle-orm';
import { makeExecutableSchema } from '@graphql-tools/schema';
import { isObjectType } from 'graphql';
import { REFERRAL_DISPLAY_FLOOR, RUNG_FLOORS, rungFor } from '@boardsesh/contribution-points';
import { typeDefs } from '@boardsesh/shared-schema';
import { referrals, userBlocks, userFollows } from '@boardsesh/db/schema';
import { db } from '../../../../db/client';
import {
  __resetContributionPointsFlagForTests,
  isContributionPointsShownTo,
} from '../../../../services/contribution-points/read-flag';
import { contributionStandingFields } from '../public-standing';
import { contributionQueries } from '../queries';
import { contextFor } from './ledger-seed';
import {
  COMMUNITY_POINTS,
  LONG_LIST_OWNERS,
  OWNER,
  ON_RUNG_TOTALS,
  PUBLIC,
  SECOND_OWNER,
  SERVICE,
  SIGNED_OUT,
  STRADDLING_TOTALS,
  THIRD_OWNER,
  VIEWER,
  askedDistinctIds,
  flagsOnFor,
  invite,
  publicStandingOf,
  readField,
  setPrivate,
  setTotals,
  usePublicStandingFixtures,
} from './public-standing-fixtures';

usePublicStandingFixtures();

describe('PublicUserProfile.contributionStanding', () => {
  it('shows the rung and lifetime points of a public account on a rung, signed in or out', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.add(SIGNED_OUT);
    const expected = {
      rung: rungFor(ON_RUNG_TOTALS.lifetimePoints).rung,
      lifetimePoints: ON_RUNG_TOTALS.lifetimePoints,
    };
    expect(await publicStandingOf(OWNER, VIEWER)).toEqual(expected);
    expect(await publicStandingOf(OWNER, null)).toEqual(expected);
    expect(await publicStandingOf(OWNER, OWNER)).toEqual(expected);
  });

  it('shows nothing for a private account, even to an approved follower or the climber', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    await setPrivate(OWNER);
    await db.insert(userFollows).values({ followerId: VIEWER, followingId: OWNER });
    expect(await publicStandingOf(OWNER, VIEWER)).toBeNull();
    expect(await publicStandingOf(OWNER, THIRD_OWNER)).toBeNull();
    expect(await publicStandingOf(OWNER, null)).toBeNull();
    expect(await publicStandingOf(OWNER, OWNER)).toBeNull();
  });

  it('shows nothing between two climbers when either one blocked the other', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.add(SIGNED_OUT);
    await db.insert(userBlocks).values({ blockerId: OWNER, blockedId: VIEWER });
    expect(await publicStandingOf(OWNER, VIEWER)).toBeNull();
    // Only the blocked pair: anyone else, signed in or out, still sees the rung.
    expect(await publicStandingOf(OWNER, THIRD_OWNER)).not.toBeNull();
    expect(await publicStandingOf(OWNER, null)).not.toBeNull();

    await db.delete(userBlocks).where(inArray(userBlocks.blockerId, [OWNER]));
    await db.insert(userBlocks).values({ blockerId: VIEWER, blockedId: OWNER });
    expect(await publicStandingOf(OWNER, VIEWER)).toBeNull();
    expect(await publicStandingOf(OWNER, OWNER)).not.toBeNull();
  });

  it('shows nothing below the first rung, or with no totals row', async () => {
    await setTotals(OWNER, { lifetimePoints: RUNG_FLOORS[0] - 1, climbingPoints: RUNG_FLOORS[0] - 1 });
    expect(rungFor(RUNG_FLOORS[0] - 1).rung).toBeNull();
    expect(await publicStandingOf(OWNER, VIEWER)).toBeNull();
    expect(await publicStandingOf(SECOND_OWNER, VIEWER)).toBeNull();
  });

  it('leaves community points out of the total and the rung below 5 counted signups', async () => {
    await setTotals(OWNER, STRADDLING_TOTALS);
    const withoutCommunity = STRADDLING_TOTALS.lifetimePoints - COMMUNITY_POINTS;
    // The fixture's point: hiding the invites moves the climber down a rung.
    expect(rungFor(withoutCommunity).rung).not.toBe(rungFor(STRADDLING_TOTALS.lifetimePoints).rung);

    await invite(OWNER, REFERRAL_DISPLAY_FLOOR - 1);
    expect(await publicStandingOf(OWNER, VIEWER)).toEqual({
      rung: rungFor(withoutCommunity).rung,
      lifetimePoints: withoutCommunity,
    });

    await db.delete(referrals).where(inArray(referrals.referrerId, [OWNER]));
    await invite(OWNER, REFERRAL_DISPLAY_FLOOR);
    expect(await publicStandingOf(OWNER, VIEWER)).toEqual({
      rung: rungFor(STRADDLING_TOTALS.lifetimePoints).rung,
      lifetimePoints: STRADDLING_TOTALS.lifetimePoints,
    });
  });

  it('does not count excluded referrals as signups', async () => {
    await setTotals(OWNER, STRADDLING_TOTALS);
    await invite(OWNER, REFERRAL_DISPLAY_FLOOR - 1, 1);
    const withoutCommunity = STRADDLING_TOTALS.lifetimePoints - COMMUNITY_POINTS;
    expect(await publicStandingOf(OWNER, VIEWER)).toEqual({
      rung: rungFor(withoutCommunity).rung,
      lifetimePoints: withoutCommunity,
    });
  });

  it.each([
    ['the service flag', SERVICE, VIEWER],
    ['contribution-points-public', PUBLIC, VIEWER],
    ["the owner's person answer", OWNER, VIEWER],
    ["the viewer's person answer", VIEWER, VIEWER],
    ['the service flag, signed out', SERVICE, null],
    ['contribution-points-public, signed out', PUBLIC, null],
    ['contribution-points-public-signed-out, signed out', SIGNED_OUT, null],
  ])('shows nothing while %s is off', async (_label, offFor, viewerUserId) => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    if (viewerUserId === null) {
      flagsOnFor.add(SIGNED_OUT);
    }
    flagsOnFor.delete(offFor);
    expect(await publicStandingOf(OWNER, viewerUserId)).toBeNull();
  });

  it('shows a signed-out visitor nothing while contribution-points-public-signed-out is off', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(SIGNED_OUT);
    expect(await publicStandingOf(OWNER, null)).toBeNull();
    // A signed-in climber shown points still sees it.
    expect(await publicStandingOf(OWNER, VIEWER)).not.toBeNull();
  });

  it('asks no person answer for a signed-out visitor, so no rollout percentage opens it', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.add(SIGNED_OUT);
    vi.mocked(fetch).mockClear();
    expect(await readField(OWNER, null)).toEqual({
      rung: rungFor(ON_RUNG_TOTALS.lifetimePoints).rung,
      lifetimePoints: ON_RUNG_TOTALS.lifetimePoints,
    });
    const askedIds = askedDistinctIds();
    expect(askedIds.length).toBeGreaterThan(0);
    // The whole-service answers and the owner's own answer, never a viewer's.
    expect(askedIds.every((distinctId) => distinctId.startsWith('system:') || distinctId === OWNER)).toBe(true);
  });

  // The whole rule for one owner on a rung with a public account: the owner's
  // answer, and the viewer's answer or, signed out, the signed-out flag.
  it.each(
    [VIEWER, null].flatMap((viewerUserId) =>
      [true, false].flatMap((ownerOn) =>
        [true, false].map((viewerOrSignedOutOn) => ({ viewerUserId, ownerOn, viewerOrSignedOutOn })),
      ),
    ),
  )(
    'viewer $viewerUserId, owner on: $ownerOn, viewer or signed-out flag on: $viewerOrSignedOutOn',
    async ({ viewerUserId, ownerOn, viewerOrSignedOutOn }) => {
      await setTotals(OWNER, ON_RUNG_TOTALS);
      if (!ownerOn) {
        flagsOnFor.delete(OWNER);
      }
      if (viewerUserId === null && viewerOrSignedOutOn) {
        flagsOnFor.add(SIGNED_OUT);
      }
      if (viewerUserId !== null && !viewerOrSignedOutOn) {
        flagsOnFor.delete(VIEWER);
      }
      const standing = await readField(OWNER, viewerUserId);
      expect(standing !== null).toBe(ownerOn && viewerOrSignedOutOn);
    },
  );

  it('with the tester list, contribution-points-public-signed-out opens no non-tester rung', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    await setTotals(SECOND_OWNER, ON_RUNG_TOTALS);
    // `contribution-points` is still the tester list, and OWNER is on none.
    flagsOnFor.add(SIGNED_OUT);
    flagsOnFor.delete(OWNER);
    expect(await publicStandingOf(OWNER, VIEWER)).toBeNull();
    expect(await publicStandingOf(OWNER, null)).toBeNull();
    // A tester's rung still shows, signed in or out.
    expect(await publicStandingOf(SECOND_OWNER, VIEWER)).not.toBeNull();
    expect(await publicStandingOf(SECOND_OWNER, null)).not.toBeNull();
    // A viewer who is no tester sees nothing.
    flagsOnFor.delete(VIEWER);
    __resetContributionPointsFlagForTests();
    expect(await publicStandingOf(SECOND_OWNER, VIEWER)).toBeNull();
  });

  it('hides an owner cached as off even with every whole-service flag on', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.add(SIGNED_OUT);
    flagsOnFor.delete(OWNER);
    // An earlier read cached the owner's answer as off.
    await isContributionPointsShownTo(OWNER);
    expect(await readField(OWNER, VIEWER)).toBeNull();
    expect(await readField(OWNER, null)).toBeNull();
    // In a list longer than a profile, read from the cache, too.
    vi.mocked(fetch).mockClear();
    const request = contextFor(VIEWER);
    const standings = await Promise.all(LONG_LIST_OWNERS.map((ownerUserId) => readField(ownerUserId, VIEWER, request)));
    expect(LONG_LIST_OWNERS[0]).toBe(OWNER);
    expect(standings[0]).toBeNull();
    expect(askedDistinctIds()).not.toContain(OWNER);
  });

  it('exposes the rung and the lifetime total only', () => {
    const schema = makeExecutableSchema({ typeDefs });
    const type = schema.getType('PublicContributionStanding');
    if (!isObjectType(type)) {
      throw new Error('missing type PublicContributionStanding');
    }
    expect(Object.keys(type.getFields()).sort()).toEqual(['lifetimePoints', 'rung']);
  });
});

describe('ContributionStanding.shownOnProfile', () => {
  /** `myContributionStanding` with `shownOnProfile` resolved, as a query selecting it would. */
  async function ownStandingOf(userId: string) {
    const ctx = contextFor(userId);
    const standing = await contributionQueries.myContributionStanding(undefined, undefined, ctx);
    if (!standing) {
      throw new Error(`no standing for ${userId}`);
    }
    return { ...standing, shownOnProfile: await contributionStandingFields.shownOnProfile(standing, undefined, ctx) };
  }

  it('is true for a public account on a rung while contribution-points-public is on', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    expect(await ownStandingOf(OWNER)).toMatchObject({ shownOnProfile: true });
  });

  it('ignores whether any one viewer, or a signed-out visitor, is shown points', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(VIEWER);
    flagsOnFor.delete(SIGNED_OUT);
    expect(await ownStandingOf(OWNER)).toMatchObject({ shownOnProfile: true });
  });

  it('is false for a private account, below the first rung, or while contribution-points-public is off', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    await setPrivate(OWNER);
    expect(await ownStandingOf(OWNER)).toMatchObject({ shownOnProfile: false });

    await setTotals(SECOND_OWNER, { lifetimePoints: RUNG_FLOORS[0] - 1, climbingPoints: RUNG_FLOORS[0] - 1 });
    expect(await ownStandingOf(SECOND_OWNER)).toMatchObject({ shownOnProfile: false, rung: null });

    await setTotals(THIRD_OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(PUBLIC);
    __resetContributionPointsFlagForTests();
    expect(await ownStandingOf(THIRD_OWNER)).toMatchObject({ shownOnProfile: false });
  });
});
