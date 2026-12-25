/**
 * What a `PublicUserProfile.contributionStanding` read waits on and costs,
 * against the real test Postgres (#8409, docs/product/contribution-points.md
 * "Public rung"). Who sees it is in public-standing.test.ts.
 *
 * - A viewer known not to be shown costs no token, no query and no owner ask:
 *   one the cache knows is no tester, and any signed-out visitor during QA.
 * - A paused Redis does not hold the profile: the token waits at most 100 ms.
 * - A profile waits for a cold owner answer, asked alongside the viewer's; a
 *   list of more than 5 owners reads the cache, where a cold one reads as off.
 * - Nobody's person answer and no query while the service is off.
 * - A list of owners is read with the same number of queries as one owner,
 *   and once the answers are cached asks PostHog nothing.
 * - A failed read or a rate limit answers null instead of failing the profile.
 */
import { describe, expect, it, vi } from 'vite-plus/test';
import { REFERRAL_DISPLAY_FLOOR, rungFor } from '@boardsesh/contribution-points';
import { db } from '../../../../db/client';
import { redisClientManager, type RedisClients } from '../../../../redis/client';
import { isContributionPointsShownTo } from '../../../../services/contribution-points/read-flag';
import { contextFor } from './ledger-seed';
import {
  LONG_LIST_OWNERS,
  ON_RUNG_TOTALS,
  OWNER,
  OWNERS,
  PUBLIC,
  RATE_LIMITED_VIEWER,
  SECOND_OWNER,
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
  warmOwnerAnswers,
} from './public-standing-fixtures';

usePublicStandingFixtures();

describe('PublicUserProfile.contributionStanding costs', () => {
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

  it('answers a signed-out visitor during QA with no token, no query and no person asked', async () => {
    await setTotals(OWNER, ON_RUNG_TOTALS);
    const redis = { eval: vi.fn(async () => [1, 60]) };
    const connected = vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(true);
    const clients = vi
      .spyOn(redisClientManager, 'getClients')
      .mockReturnValue({ publisher: redis } as unknown as RedisClients);
    const selects = vi.spyOn(db, 'select');
    try {
      expect(await readField(OWNER, null)).toBeNull();
      expect(selects).not.toHaveBeenCalled();
      expect(redis.eval).not.toHaveBeenCalled();
    } finally {
      selects.mockRestore();
      connected.mockRestore();
      clients.mockRestore();
    }
    expect(askedDistinctIds().every((distinctId) => distinctId.startsWith('system:'))).toBe(true);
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
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        distinct_id: string;
        flag_keys_to_evaluate: string[];
      };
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
});
