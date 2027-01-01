import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { and, eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ProfileBenchmarksInput } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import {
  PROFILE_BENCHMARKS_RATE_LIMIT,
  profileBenchmarksQueries,
} from '../graphql/resolvers/ticks/profile-benchmarks/queries';
import { insertBenchmarkClimb, insertBenchmarkUsers, profileBenchmarksFor } from './helpers/profile-benchmarks-fixture';

/**
 * The privacy matrix of `privacy-read-boundaries-profile-summary.test.ts`, read
 * through `profileBenchmarks`: a private account, an accepted follower, a
 * stranger with a pending request and an anonymous reader. Each send follows
 * its author's audience, as the logbook reads it, so a benchmark counts as
 * sent only when the reader may see a send of it.
 */

const owner = 'bench-privacy-owner';
const approved = 'bench-privacy-approved';
const stranger = 'bench-privacy-stranger';
// One benchmark per tick, so `done` counts the visible ticks.
const tickIds = ['bench-normal', 'bench-only-me', 'bench-public', 'bench-stale-public', 'bench-aurora'];

beforeAll(async () => {
  await insertBenchmarkUsers(owner, approved, stranger);
  await db.insert(schema.userProfiles).values({ userId: owner, isPrivate: true, privacyRevision: 2 });
  await db.insert(schema.userFollows).values({ followerId: approved, followingId: owner });
  await db.insert(schema.userFollowRequests).values({ requesterId: stranger, recipientId: owner });
  for (const uuid of tickIds) {
    await insertBenchmarkClimb(`climb-${uuid}`, { 40: 18 });
  }
  await db.insert(schema.boardseshTicks).values(
    tickIds.map((uuid) => ({
      uuid,
      userId: owner,
      climbUuid: `climb-${uuid}`,
      boardType: 'kilter',
      angle: 40,
      status: 'send' as const,
      difficulty: 18,
      climbedAt: '2026-01-01 10:00:00',
      ...(uuid === 'bench-aurora' ? { origin: 'aurora_pull' as const, auroraId: 'bench-aurora-id' } : {}),
    })),
  );
  await db.insert(schema.contentPrivacy).values([
    { entityType: 'tick', entityId: 'bench-only-me', ownerId: owner, audience: 'only_me' },
    { entityType: 'tick', entityId: 'bench-public', ownerId: owner, audience: 'public', publicConsentRevision: 2 },
    {
      entityType: 'tick',
      entityId: 'bench-stale-public',
      ownerId: owner,
      audience: 'public',
      publicConsentRevision: 1,
    },
    { entityType: 'tick', entityId: 'bench-aurora', ownerId: owner, audience: 'public', publicConsentRevision: 2 },
  ]);
});

const KILTER = { boardType: 'kilter' };

describe('profileBenchmarks on a private account', () => {
  it('counts every send for its owner', async () => {
    const result = await profileBenchmarksFor(owner, KILTER, owner);
    expect(result.overall).toEqual({ done: 5, total: 5 });
  });

  it('shows an accepted follower what the author allows: never an Only me send', async () => {
    const result = await profileBenchmarksFor(owner, KILTER, approved);
    expect(result.overall).toEqual({ done: 4, total: 5 });
  });

  it.each([
    ['a stranger with a pending request', stranger],
    ['an anonymous reader', null],
  ])('gives %s only the sends with current public consent', async (_label, viewer) => {
    const result = await profileBenchmarksFor(owner, KILTER, viewer);
    expect(result.overall).toEqual({ done: 2, total: 5 });
  });

  it.each([
    ['its owner', owner, 5],
    ['an accepted follower', approved, 4],
    ['a stranger with a pending request', stranger, 2],
    ['an anonymous reader', null, 2],
  ])('counts the period across every board from the sends %s may see', async (_label, viewer, firstSends) => {
    const result = await profileBenchmarksFor(owner, { month: '2026-01' }, viewer);
    expect(result.period?.firstSends).toBe(firstSends);
    // The aggregates include explicitly published sends. The private
    // climber's identity still needs a grant before highlighting examples.
    const mayReadHistory = viewer === owner || viewer === approved;
    expect(result.period?.examples).toHaveLength(mayReadHistory ? Math.min(firstSends, 3) : 0);
  });

  it('answers with no setup, not an error, when nothing is public', async () => {
    await db
      .delete(schema.contentPrivacy)
      .where(and(eq(schema.contentPrivacy.ownerId, owner), eq(schema.contentPrivacy.audience, 'public')));
    const result = await profileBenchmarksFor(owner, KILTER, stranger);
    expect(result).toMatchObject({ setup: null, setups: [], grades: [], overall: { done: 0, total: 0 }, period: null });
    const withMonth = await profileBenchmarksFor(owner, { month: '2026-01' }, stranger);
    expect(withMonth).toMatchObject({ setup: null, period: { firstSends: 0, examples: [], completedGrades: [] } });
  });
});

describe('profileBenchmarks rate limit', () => {
  const anonymous = (clientIp: string) =>
    ({ connectionId: `bench-limits-${clientIp}`, isAuthenticated: false, clientIp }) as ConnectionContext;
  // A month that fails validation: the limit is counted first, and these calls never read anything.
  const malformed = { month: '2026-13' } as ProfileBenchmarksInput;
  const call = (clientIp: string, input: ProfileBenchmarksInput = malformed) =>
    profileBenchmarksQueries.profileBenchmarks(undefined, { userId: 'bench-nobody', input }, anonymous(clientIp));

  it('stops an anonymous IP past the limit, before it validates or reads anything', async () => {
    const clientIp = '203.0.113.81';
    for (let attempt = 0; attempt < PROFILE_BENCHMARKS_RATE_LIMIT; attempt += 1) {
      await expect(call(clientIp)).rejects.toThrow('Month must be YYYY-MM');
    }
    await expect(call(clientIp)).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
    await expect(call(clientIp, {})).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
    // Another reader keeps their own budget.
    await expect(call('203.0.113.82')).rejects.toThrow('Month must be YYYY-MM');
  });
});
