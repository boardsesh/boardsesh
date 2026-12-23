/**
 * Shared fixtures for the `PublicUserProfile.contributionStanding` tests
 * (public-standing.test.ts for who sees what, public-standing-costs.test.ts
 * for what a read waits on and costs). PostHog is stubbed per flag key and
 * distinct id from `flagsOnFor`, so each flag of the rule can be turned off on
 * its own; every test starts in the QA period (`ALL_ON`).
 */
import { afterAll, beforeAll, beforeEach, vi } from 'vite-plus/test';
import { inArray } from 'drizzle-orm';
import { REFERRAL_DISPLAY_FLOOR, RUNG_FLOORS } from '@boardsesh/contribution-points';
import { contributionTotals, referrals, userFollows, userProfiles, users } from '@boardsesh/db/schema';
import { db } from '../../../../db/client';
import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import {
  CONTRIBUTION_POINTS_LAUNCH_PROBE_ID,
  __resetContributionPointsFlagForTests,
  isContributionPointsShownTo,
} from '../../../../services/contribution-points/read-flag';
import { publicContributionStandingFields } from '../public-standing';
import { contextFor } from './ledger-seed';

export const OWNER = 'cp-public-owner';
export const SECOND_OWNER = 'cp-public-second';
export const THIRD_OWNER = 'cp-public-third';
export const VIEWER = 'cp-public-viewer';
export const OWNERS = [OWNER, SECOND_OWNER, THIRD_OWNER];
/** With `OWNERS`, one more owner than a batch waits for. */
export const LONG_LIST_OWNERS = [...OWNERS, 'cp-public-fourth', 'cp-public-fifth', 'cp-public-sixth'];
export const RATE_LIMITED_VIEWER = 'cp-public-rate-limited';
const INVITEES = Array.from({ length: REFERRAL_DISPLAY_FLOOR + 1 }, (_, index) => `cp-public-invitee-${index + 1}`);
const ACCOUNTS = [...LONG_LIST_OWNERS, VIEWER, RATE_LIMITED_VIEWER, ...INVITEES];

export const SERVICE = 'system:contribution-points';
export const PUBLIC = 'system:contribution-points-public';
export const SIGNED_OUT = 'system:contribution-points-public-signed-out';
/** On only when `contribution-points` is a plain 100% condition: launch. */
export const LAUNCH_PROBE = CONTRIBUTION_POINTS_LAUNCH_PROBE_ID;
/** Distinct ids PostHog answers on for; every flag key reads from the same set. */
export const flagsOnFor = new Set<string>();
/** The QA period: everything on but `contribution-points-public-signed-out` and the launch probe. */
const ALL_ON = [SERVICE, PUBLIC, ...LONG_LIST_OWNERS, VIEWER, RATE_LIMITED_VIEWER];

/** The distinct ids PostHog was asked about, in order. */
export const askedDistinctIds = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([, init]) =>
      typeof init?.body === 'string' ? (JSON.parse(init.body) as { distinct_id: string }).distinct_id : '',
    );

/** The community points straddle this rung floor, whatever the ladder is retuned to. */
const CROSSED_FLOOR = RUNG_FLOORS[3];
export const COMMUNITY_POINTS = 20;
export const STRADDLING_TOTALS = {
  lifetimePoints: CROSSED_FLOOR + COMMUNITY_POINTS / 2,
  climbingPoints: CROSSED_FLOOR - COMMUNITY_POINTS / 2 - 10,
  settingPoints: 6,
  helpPoints: 4,
  communityPoints: COMMUNITY_POINTS,
};
export const ON_RUNG_TOTALS = { lifetimePoints: RUNG_FLOORS[1] + 3, climbingPoints: RUNG_FLOORS[1] + 3 };

export const readField = (ownerUserId: string, viewerUserId: string | null, ctx = contextFor(viewerUserId)) =>
  publicContributionStandingFields.contributionStanding({ id: ownerUserId }, undefined, ctx);

/**
 * Ask PostHog about every owner first, as an earlier read would have: the
 * field reads the owners' answers from the cache without waiting.
 */
export async function warmOwnerAnswers(): Promise<void> {
  await Promise.all(OWNERS.map((ownerUserId) => isContributionPointsShownTo(ownerUserId)));
}

export async function publicStandingOf(ownerUserId: string, viewerUserId: string | null) {
  await warmOwnerAnswers();
  return readField(ownerUserId, viewerUserId);
}

export async function setPrivate(userId: string): Promise<void> {
  await db
    .insert(userProfiles)
    .values({ userId, isPrivate: true })
    .onConflictDoUpdate({ target: userProfiles.userId, set: { isPrivate: true } });
}

export async function setTotals(userId: string, totals: Partial<typeof STRADDLING_TOTALS>): Promise<void> {
  await db.insert(contributionTotals).values({ userId, ...totals });
}

/** `count` counted signups, then `excludedCount` an admin has excluded. */
export async function invite(referrerId: string, count: number, excludedCount = 0): Promise<void> {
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

/** Seed the accounts once, stub PostHog and clear the fixtures before each test. */
export function usePublicStandingFixtures(): void {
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
}
