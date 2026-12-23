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
 *   the owner's and the viewer's person answers. A signed-out viewer has no
 *   person answer: `contribution-points-public-signed-out` decides for them.
 * - Once that launch flag is on, owners' answers are not asked.
 * - A viewer the cache knows is not shown points costs no query and no owner ask.
 * - A profile waits for a cold owner answer; a list of more than 5 owners
 *   reads the cache, where a cold one reads as off.
 * - A profile asks its owner's answer alongside the viewer's, and nobody's
 *   person answer and no query while the service is off.
 * - A paused Redis does not hold the profile: the token waits at most 100 ms.
 * - A list of owners is read with the same number of queries as one owner,
 *   and once the answers are cached asks PostHog nothing.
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
import { redisClientManager, type RedisClients } from '../../../../redis/client';
import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import {
  __resetContributionPointsFlagForTests,
  isContributionPointsShownTo,
} from '../../../../services/contribution-points/read-flag';
import { contributionStandingFields, publicContributionStandingFields } from '../public-standing';
import { contributionQueries } from '../queries';
import { contextFor } from './ledger-seed';

const OWNER = 'cp-public-owner';
const SECOND_OWNER = 'cp-public-second';
const THIRD_OWNER = 'cp-public-third';
const VIEWER = 'cp-public-viewer';
const OWNERS = [OWNER, SECOND_OWNER, THIRD_OWNER];
/** With `OWNERS`, one more owner than a batch waits for. */
const LONG_LIST_OWNERS = [...OWNERS, 'cp-public-fourth', 'cp-public-fifth', 'cp-public-sixth'];
const RATE_LIMITED_VIEWER = 'cp-public-rate-limited';
const INVITEES = Array.from({ length: REFERRAL_DISPLAY_FLOOR + 1 }, (_, index) => `cp-public-invitee-${index + 1}`);
const ACCOUNTS = [...LONG_LIST_OWNERS, VIEWER, RATE_LIMITED_VIEWER, ...INVITEES];

const SERVICE = 'system:contribution-points';
const PUBLIC = 'system:contribution-points-public';
const SIGNED_OUT = 'system:contribution-points-public-signed-out';
/** Distinct ids PostHog answers on for; every flag key reads from the same set. */
const flagsOnFor = new Set<string>();
/** The QA period: everything on but the launch flag, `contribution-points-public-signed-out`. */
const ALL_ON = [SERVICE, PUBLIC, ...LONG_LIST_OWNERS, VIEWER, RATE_LIMITED_VIEWER];

/** The distinct ids PostHog was asked about, in order. */
const askedDistinctIds = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([, init]) =>
      typeof init?.body === 'string' ? (JSON.parse(init.body) as { distinct_id: string }).distinct_id : '',
    );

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
  await db.delete(referrals).where(inArray(referrals.referrerId, LONG_LIST_OWNERS));
  await db.delete(contributionTotals).where(inArray(contributionTotals.userId, LONG_LIST_OWNERS));
  await db.delete(userFollows).where(inArray(userFollows.followingId, LONG_LIST_OWNERS));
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
    expect(askedIds.every((distinctId) => distinctId.startsWith('system:'))).toBe(true);
  });

  it('once contribution-points-public-signed-out is on, shows owners on a rung without asking theirs', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.add(SIGNED_OUT);
    // Off for the owner: at launch the answer would be on, and it is not asked.
    flagsOnFor.delete(OWNER);
    expect(await readField(OWNER, VIEWER)).toEqual({
      rung: rungFor(ON_RUNG_TOTALS.lifetimePoints).rung,
      lifetimePoints: ON_RUNG_TOTALS.lifetimePoints,
    });
    expect(askedDistinctIds()).not.toContain(OWNER);
  });

  it('runs no query and asks no owner once the cache knows the viewer is not shown points', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(VIEWER);
    // An earlier read cached the viewer's answer.
    await isContributionPointsShownTo(VIEWER);
    vi.mocked(fetch).mockClear();
    const selects = vi.spyOn(db, 'select');
    try {
      expect(await readField(OWNER, VIEWER)).toBeNull();
      expect(selects).not.toHaveBeenCalled();
    } finally {
      selects.mockRestore();
    }
    expect(askedDistinctIds()).not.toContain(OWNER);
  });

  it('does not hold the profile on a paused Redis: the token waits at most 100 ms', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    await warmOwnerAnswers();
    await isContributionPointsShownTo(VIEWER);
    const paused = { eval: vi.fn(() => new Promise<never>(() => undefined)) };
    const connected = vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(true);
    const clients = vi
      .spyOn(redisClientManager, 'getClients')
      .mockReturnValue({ publisher: paused } as unknown as RedisClients);
    try {
      const startedAt = Date.now();
      expect(await readField(OWNER, VIEWER)).not.toBeNull();
      expect(paused.eval).toHaveBeenCalled();
      expect(Date.now() - startedAt).toBeLessThan(1_000);
    } finally {
      connected.mockRestore();
      clients.mockRestore();
    }
  });

  it('waits for a cold owner answer on a profile, so the rung is there on first open', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    expect(await readField(OWNER, VIEWER)).toEqual({
      rung: rungFor(ON_RUNG_TOTALS.lifetimePoints).rung,
      lifetimePoints: ON_RUNG_TOTALS.lifetimePoints,
    });
  });

  it("asks a profile's owner answer alongside the viewer's, not after it", async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    // Warm the whole-service answers, so only the two person answers are cold.
    await readField(SECOND_OWNER, null);
    let ownerAsked: () => void = () => undefined;
    const ownerAskedPromise = new Promise<void>((resolve) => {
      ownerAsked = resolve;
    });
    let ownerAskedWhileViewerPending = false;
    const answerFor = (distinctId: string, flagKey: string) =>
      new Response(JSON.stringify({ flags: { [flagKey]: { enabled: flagsOnFor.has(distinctId) } } }));
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { distinct_id: string; flag_keys_to_evaluate: string[] };
      const [flagKey] = body.flag_keys_to_evaluate;
      if (body.distinct_id === OWNER) {
        ownerAsked();
      }
      if (body.distinct_id === VIEWER) {
        // Hold the viewer's answer until the owner is asked; a serial read would only time out here.
        ownerAskedWhileViewerPending = await Promise.race([
          ownerAskedPromise.then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
        ]);
      }
      return answerFor(body.distinct_id, flagKey);
    });
    expect(await readField(OWNER, VIEWER)).not.toBeNull();
    expect(ownerAskedWhileViewerPending).toBe(true);
  });

  it('asks PostHog about no person and runs no query while the service is off', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    flagsOnFor.delete(PUBLIC);
    const selects = vi.spyOn(db, 'select');
    try {
      expect(await readField(OWNER, VIEWER)).toBeNull();
      expect(selects).not.toHaveBeenCalled();
    } finally {
      selects.mockRestore();
    }
    expect(askedDistinctIds().every((distinctId) => distinctId.startsWith('system:'))).toBe(true);
  });

  it('reads cold owner answers in a long list as off, and shows the rungs once cached', async () => {
    await Promise.all(LONG_LIST_OWNERS.map((ownerUserId) => setTotals(ownerUserId, ON_RUNG_TOTALS)));
    const readList = () => {
      const request = contextFor(VIEWER);
      return Promise.all(LONG_LIST_OWNERS.map((ownerUserId) => readField(ownerUserId, VIEWER, request)));
    };
    expect(await readList()).toEqual(LONG_LIST_OWNERS.map(() => null));
    // The cold read started the owners' refreshes in the background.
    await vi.waitFor(async () => expect((await readList()).every((standing) => standing !== null)).toBe(true));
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
