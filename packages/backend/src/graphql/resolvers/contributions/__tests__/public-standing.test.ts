/**
 * `PublicUserProfile.contributionStanding` against the real test Postgres
 * (#8409, docs/product/contribution-points.md "Public rung"): another
 * climber's rung and lifetime points, and `ContributionStanding.shownOnProfile`
 * on the climber's own standing. PostHog is stubbed per flag key and
 * distinct id, so each flag of the rule can be turned off on its own.
 *
 * - A private account shows nothing, even to an approved follower or itself.
 * - Below the first rung shows nothing.
 * - Below 5 counted signups community points are left out of the total and the rung.
 * - Excluded referrals are not counted signups.
 * - Every flag in the rule closes it: the service, `contribution-points-public`,
 *   the owner's and the viewer's person answers. Signed out is asked under a
 *   fixed id, so it opens only with a 100% rollout.
 * - The owner's answer is read from the cache: a cold one reads as off.
 * - A list of owners is read with the same number of queries as one owner,
 *   and asks PostHog only about the viewer.
 * - A failed read or a rate limit answers null instead of failing the profile.
 * - The type has the rung and the lifetime total, nothing else.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { inArray } from 'drizzle-orm';
import { makeExecutableSchema } from '@graphql-tools/schema';
import { isObjectType } from 'graphql';
import { REFERRAL_DISPLAY_FLOOR, RUNG_FLOORS, rungFor } from '@boardsesh/contribution-points';
import { typeDefs } from '@boardsesh/shared-schema';
import { contributionTotals, referrals, userFollows, userProfiles, users } from '@boardsesh/db/schema';
import { db } from '../../../../db/client';
import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import {
  __resetContributionPointsFlagForTests,
  isContributionPointsShownTo,
  SIGNED_OUT_VIEWER_DISTINCT_ID,
} from '../../../../services/contribution-points/read-flag';
import { contributionStandingFields, publicContributionStandingFields } from '../public-standing';
import { contributionQueries } from '../queries';
import { contextFor } from './ledger-seed';

const OWNER = 'cp-public-owner';
const SECOND_OWNER = 'cp-public-second';
const THIRD_OWNER = 'cp-public-third';
const VIEWER = 'cp-public-viewer';
const OWNERS = [OWNER, SECOND_OWNER, THIRD_OWNER];
const RATE_LIMITED_VIEWER = 'cp-public-rate-limited';
const INVITEES = Array.from({ length: REFERRAL_DISPLAY_FLOOR + 1 }, (_, index) => `cp-public-invitee-${index + 1}`);
const ACCOUNTS = [...OWNERS, VIEWER, RATE_LIMITED_VIEWER, ...INVITEES];

const SERVICE = 'system:contribution-points';
const PUBLIC = 'system:contribution-points-public';
/** Distinct ids PostHog answers on for; every flag key reads from the same set. */
const flagsOnFor = new Set<string>();
const ALL_ON = [SERVICE, PUBLIC, ...OWNERS, VIEWER, RATE_LIMITED_VIEWER, SIGNED_OUT_VIEWER_DISTINCT_ID];

/** The community points straddle this rung floor, whatever the ladder is retuned to. */
const CROSSED_FLOOR = RUNG_FLOORS[3];
const COMMUNITY_POINTS = 20;
const STRADDLING_TOTALS = {
  lifetimePoints: CROSSED_FLOOR + COMMUNITY_POINTS / 2,
  climbingPoints: CROSSED_FLOOR - COMMUNITY_POINTS / 2 - 10,
  settingPoints: 6,
  helpPoints: 4,
  communityPoints: COMMUNITY_POINTS,
};
const ON_RUNG_TOTALS = { lifetimePoints: RUNG_FLOORS[1] + 3, climbingPoints: RUNG_FLOORS[1] + 3 };

const readField = (ownerUserId: string, viewerUserId: string | null, ctx = contextFor(viewerUserId)) =>
  publicContributionStandingFields.contributionStanding({ id: ownerUserId }, undefined, ctx);

/**
 * Ask PostHog about every owner first, as an earlier read would have: the
 * field reads the owners' answers from the cache without waiting.
 */
async function warmOwnerAnswers(): Promise<void> {
  await Promise.all(OWNERS.map((ownerUserId) => isContributionPointsShownTo(ownerUserId)));
}

async function publicStandingOf(ownerUserId: string, viewerUserId: string | null) {
  await warmOwnerAnswers();
  return readField(ownerUserId, viewerUserId);
}

async function setPrivate(userId: string): Promise<void> {
  await db
    .insert(userProfiles)
    .values({ userId, isPrivate: true })
    .onConflictDoUpdate({ target: userProfiles.userId, set: { isPrivate: true } });
}

async function setTotals(userId: string, totals: Partial<typeof STRADDLING_TOTALS>): Promise<void> {
  await db.insert(contributionTotals).values({ userId, ...totals });
}

/** `count` counted signups, then `excludedCount` an admin has excluded. */
async function invite(referrerId: string, count: number, excludedCount = 0): Promise<void> {
  const signedUpAt = new Date('2026-01-05T09:00:00Z');
  await db.insert(referrals).values(
    INVITEES.slice(0, count + excludedCount).map((userId, index) => ({
      userId,
      referrerId,
      signedUpAt,
      checkAfter: null,
      excluded: index >= count,
    })),
  );
}

async function clearFixtures(): Promise<void> {
  await db.delete(referrals).where(inArray(referrals.referrerId, OWNERS));
  await db.delete(contributionTotals).where(inArray(contributionTotals.userId, OWNERS));
  await db.delete(userFollows).where(inArray(userFollows.followingId, OWNERS));
  await db.delete(userProfiles).where(inArray(userProfiles.userId, ACCOUNTS));
}

beforeAll(async () => {
  await setupWorkerDatabase();
  await db
    .insert(users)
    .values(ACCOUNTS.map((id) => ({ id, email: `${id}@test.com`, name: id })))
    .onConflictDoNothing();
});

beforeEach(async () => {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
  vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', undefined);
  vi.stubEnv('POSTHOG_HOST', 'https://us.i.posthog.com');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: URL | string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { distinct_id: string; flag_keys_to_evaluate: string[] };
      const [flagKey] = body.flag_keys_to_evaluate;
      return new Response(JSON.stringify({ flags: { [flagKey]: { enabled: flagsOnFor.has(body.distinct_id) } } }));
    }),
  );
  flagsOnFor.clear();
  ALL_ON.forEach((distinctId) => flagsOnFor.add(distinctId));
  __resetContributionPointsFlagForTests();
  await clearFixtures();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await clearFixtures();
  await db.delete(users).where(inArray(users.id, ACCOUNTS));
});

describe('PublicUserProfile.contributionStanding', () => {
  it('shows the rung and lifetime points of a public account on a rung, signed in or out', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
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
    ["the owner's person answer, signed out", OWNER, null],
  ])('shows nothing while %s is off', async (_label, offFor, viewerUserId) => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(offFor);
    expect(await publicStandingOf(OWNER, viewerUserId)).toBeNull();
  });

  it('shows a signed-out visitor nothing while the rollout lists only testers', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(SIGNED_OUT_VIEWER_DISTINCT_ID);
    expect(await publicStandingOf(OWNER, null)).toBeNull();
    // A signed-in tester still sees it.
    expect(await publicStandingOf(OWNER, VIEWER)).not.toBeNull();
  });

  it('shows a signed-out visitor the rung once the signed-out id is on (a 100% rollout)', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(VIEWER);
    expect(await publicStandingOf(OWNER, null)).toEqual({
      rung: rungFor(ON_RUNG_TOTALS.lifetimePoints).rung,
      lifetimePoints: ON_RUNG_TOTALS.lifetimePoints,
    });
  });

  it('reads a cold owner answer as off, and shows the rung once it is cached', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    expect(await readField(OWNER, VIEWER)).toBeNull();
    // The cold read started the owner's refresh in the background.
    await vi.waitFor(async () => expect(await readField(OWNER, VIEWER)).not.toBeNull());
  });

  it('reads a list of owners with as many queries as one owner', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    await setTotals(SECOND_OWNER, STRADDLING_TOTALS);
    await setTotals(THIRD_OWNER, ON_RUNG_TOTALS);
    await setPrivate(THIRD_OWNER);
    await invite(SECOND_OWNER, REFERRAL_DISPLAY_FLOOR);
    // Warm the flag caches, as an earlier read would have.
    await publicStandingOf(OWNER, VIEWER);
    const flagRequests = vi.mocked(fetch);
    flagRequests.mockClear();

    const selects = vi.spyOn(db, 'select');
    try {
      await readField(OWNER, VIEWER);
      const queriesForOne = selects.mock.calls.length;
      expect(queriesForOne).toBeGreaterThan(0);
      selects.mockClear();
      const request = contextFor(VIEWER);
      const standings = await Promise.all(OWNERS.map((ownerUserId) => readField(ownerUserId, VIEWER, request)));
      expect(selects.mock.calls.length).toBe(queriesForOne);
      // Every answer was cached: the list asked PostHog nothing.
      expect(flagRequests).not.toHaveBeenCalled();
      expect(standings).toEqual([
        { rung: rungFor(ON_RUNG_TOTALS.lifetimePoints).rung, lifetimePoints: ON_RUNG_TOTALS.lifetimePoints },
        { rung: rungFor(STRADDLING_TOTALS.lifetimePoints).rung, lifetimePoints: STRADDLING_TOTALS.lifetimePoints },
        null,
      ]);
    } finally {
      selects.mockRestore();
    }
  });

  it('answers null instead of failing the profile when the read fails', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    await warmOwnerAnswers();
    const selects = vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error('statement timeout');
    });
    try {
      await expect(readField(OWNER, VIEWER)).resolves.toBeNull();
    } finally {
      selects.mockRestore();
    }
  });

  it('answers null once the viewer is over the rate limit', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    await warmOwnerAnswers();
    const standings = [];
    // Sequential: each read is its own request, so each pays one token.
    for (let read = 0; read < 61; read += 1) {
      standings.push(await readField(OWNER, RATE_LIMITED_VIEWER));
    }
    expect(standings[0]).not.toBeNull();
    expect(standings.at(-1)).toBeNull();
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
    flagsOnFor.delete(SIGNED_OUT_VIEWER_DISTINCT_ID);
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
