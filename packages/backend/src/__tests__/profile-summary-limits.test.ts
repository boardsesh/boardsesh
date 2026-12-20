import { beforeAll, describe, expect, it } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ProfileSummaryInput } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { PROFILE_SUMMARY_RATE_LIMIT, profileSummaryQueries } from '../graphql/resolvers/ticks/profile-summary/queries';
import { PROFILE_SUMMARY_MAX_TICKS } from '../graphql/resolvers/ticks/profile-summary/tick-facts';
import { ALL_TIME, insertClimb, insertUsers, profileSummaryFor } from './helpers/profile-summary-fixture';

/**
 * What one `profileSummary` call may cost. It reads and buckets a whole
 * logbook, anybody may call it without signing in, and anybody can make their
 * own logbook huge with one import. So the read is capped, and the calls are
 * counted per reader the way the other public reads are.
 */

const HEAVY = 'profile-limits-heavy';
const OLDEST_EXTRA = 3;
const INSERT_CHUNK = 4_000;

function anonymousContext(clientIp: string): ConnectionContext {
  return { connectionId: `profile-limits-${clientIp}`, isAuthenticated: false, clientIp } as ConnectionContext;
}

// A month that fails validation: the limit is counted before validation, and
// these calls never reach the database.
const MALFORMED = { period: 'month', month: '2026-13' } as const;

function callAnonymously(clientIp: string, input: ProfileSummaryInput = MALFORMED) {
  return profileSummaryQueries.profileSummary(
    undefined,
    { userId: 'profile-limits-nobody', input },
    anonymousContext(clientIp),
  );
}

function rejectionCodes(results: PromiseSettledResult<unknown>[]): (string | undefined)[] {
  return results.map((result) =>
    result.status === 'rejected' ? (result.reason as { extensions?: { code?: string } }).extensions?.code : 'ok',
  );
}

beforeAll(async () => {
  await insertUsers(HEAVY);
  await insertClimb('profile-limits-climb');
  // The cap's worth of sends in 2026, then three older ones in January 2014
  // that fall past it.
  const rows = Array.from({ length: PROFILE_SUMMARY_MAX_TICKS + OLDEST_EXTRA }, (_unused, index) => {
    const isOldest = index >= PROFILE_SUMMARY_MAX_TICKS;
    const minute = String(index % 60).padStart(2, '0');
    const second = String(Math.floor(index / 60) % 60).padStart(2, '0');
    return {
      uuid: `profile-limits-${index}`,
      userId: HEAVY,
      climbUuid: 'profile-limits-climb',
      boardType: 'kilter',
      angle: 40,
      status: 'send' as const,
      difficulty: 20,
      climbedAt: isOldest
        ? `2014-01-0${index - PROFILE_SUMMARY_MAX_TICKS + 1} 10:00:00`
        : `2026-02-01 10:${minute}:${second}`,
    };
  });
  for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
    await db.insert(dbSchema.boardseshTicks).values(rows.slice(start, start + INSERT_CHUNK));
  }
});

describe('profileSummary tick cap', () => {
  it('reads the newest ticks up to the cap and leaves the oldest out', async () => {
    const summary = await profileSummaryFor(HEAVY, ALL_TIME, HEAVY);
    expect(summary.totals.ticks).toBe(PROFILE_SUMMARY_MAX_TICKS);
    expect(summary.scope.availableMonths).toEqual(['2026-02']);
  });
});

describe('profileSummary rate limit', () => {
  it('stops an anonymous IP past the limit, before it validates or reads anything', async () => {
    const clientIp = '203.0.113.71';
    for (let call = 0; call < PROFILE_SUMMARY_RATE_LIMIT; call += 1) {
      await expect(callAnonymously(clientIp)).rejects.toThrow('Month must be YYYY-MM');
    }
    await expect(callAnonymously(clientIp)).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
    await expect(callAnonymously(clientIp, ALL_TIME)).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
    // Another reader keeps their own budget.
    await expect(callAnonymously('203.0.113.72')).rejects.toThrow('Month must be YYYY-MM');
  });

  it('counts every alias of the field in one request', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: PROFILE_SUMMARY_RATE_LIMIT + 5 }, () => callAnonymously('203.0.113.73')),
    );
    const codes = rejectionCodes(results);
    expect(codes.filter((code) => code === 'RATE_LIMITED')).toHaveLength(5);
    expect(codes.filter((code) => code === 'ok')).toHaveLength(0);
  });
});
