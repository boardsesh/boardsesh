import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { nativeReleasePolicyMutations, nativeReleasePolicyQueries } from '../graphql/resolvers/native-release-policies';
import { readNativeReleaseAdvicePolicy, setNativeReleasePolicy } from '../services/native-release-policies';
import * as rateHelpers from '../graphql/resolvers/shared/helpers';

const ADMIN = 'native-release-global-admin';
const SCOPED_ADMIN = 'native-release-scoped-admin';
const LEADER = 'native-release-global-leader';
const MEMBER = 'native-release-member';
const SUBJECTS = [ADMIN, SCOPED_ADMIN, LEADER, MEMBER];
const context = (userId?: string): ConnectionContext =>
  ({ connectionId: `native-release-${userId ?? 'anon'}`, isAuthenticated: !!userId, userId }) as ConnectionContext;
const settings = {
  platform: 'ios' as const,
  nativeVersion: '2.8.2',
  bad: true,
  firstFixedVersion: '2.8.3',
  reason: 'Internal reproduction details',
};
const save = (input: unknown = settings) =>
  nativeReleasePolicyMutations.adminSetNativeReleasePolicy(null, { input }, context(ADMIN));

beforeAll(async () => {
  await db
    .insert(dbSchema.users)
    .values(SUBJECTS.map((id) => ({ id, email: `${id}@test.invalid`, name: id })))
    .onConflictDoNothing();
});
beforeEach(async () => {
  await db.delete(dbSchema.nativeReleasePolicies);
  await db.delete(dbSchema.communityRoles).where(inArray(dbSchema.communityRoles.userId, SUBJECTS));
  await db.insert(dbSchema.communityRoles).values([
    { userId: ADMIN, role: 'admin', boardType: null },
    { userId: SCOPED_ADMIN, role: 'admin', boardType: 'kilter' },
    { userId: LEADER, role: 'community_leader', boardType: null },
  ]);
});

describe('global-admin native release settings', () => {
  it('denies signed-out, ordinary, leader and board-scoped admin access without writes', async () => {
    for (const caller of [context(), context(MEMBER), context(LEADER), context(SCOPED_ADMIN)]) {
      await expect(nativeReleasePolicyQueries.adminNativeReleasePolicies(null, {}, caller)).rejects.toThrow();
      await expect(
        nativeReleasePolicyMutations.adminSetNativeReleasePolicy(null, { input: settings }, caller),
      ).rejects.toThrow();
    }
    expect(await db.select().from(dbSchema.nativeReleasePolicies)).toEqual([]);
  });

  it('also requires a global admin when the settings service is called directly', async () => {
    await expect(setNativeReleasePolicy(LEADER, settings)).rejects.toThrow('Global admin');
    await expect(setNativeReleasePolicy(SCOPED_ADMIN, settings)).rejects.toThrow('Global admin');
    await expect(setNativeReleasePolicy(MEMBER, settings)).rejects.toThrow('Global admin');
    expect(await db.select().from(dbSchema.nativeReleasePolicies)).toEqual([]);
  });

  it('rejects an admin revoked after the resolver guard but before the settings write', async () => {
    const originalTransaction = db.transaction.bind(db);
    const transaction = vi.spyOn(db, 'transaction').mockImplementationOnce(async (work, configuration) => {
      await db.delete(dbSchema.communityRoles).where(eq(dbSchema.communityRoles.userId, ADMIN));
      return originalTransaction(work, configuration);
    });
    try {
      await expect(save()).rejects.toThrow('Global admin');
      expect(await db.select().from(dbSchema.nativeReleasePolicies)).toEqual([]);
    } finally {
      transaction.mockRestore();
    }
  });

  it('saves one row per platform/version and retains a cleared row with its creation time', async () => {
    const created = await save();
    expect(created).toMatchObject({ ...settings, setBy: ADMIN });
    const cleared = await save({ ...settings, bad: false });
    expect(cleared).toMatchObject({ bad: false, createdAt: created.createdAt, reason: settings.reason });
    expect(Date.parse(cleared.updatedAt)).toBeGreaterThanOrEqual(Date.parse(created.updatedAt));
    const listed = await nativeReleasePolicyQueries.adminNativeReleasePolicies(null, {}, context(ADMIN));
    expect(listed).toEqual([cleared]);
    expect(await db.select().from(dbSchema.nativeReleasePolicies)).toHaveLength(1);
  });

  it('can mark a release bad before a fixed version is known', async () => {
    const created = await save({ platform: 'android', nativeVersion: '2.8.2', bad: true });
    expect(created).toMatchObject({ platform: 'android', bad: true, firstFixedVersion: null, reason: null });
    expect(await readNativeReleaseAdvicePolicy('android', '2.8.2', '2.9.0')).toEqual({
      installedBad: true,
      firstFixedVersion: null,
      targetBad: false,
    });
  });

  it.each([
    { ...settings, platform: 'web' },
    { ...settings, nativeVersion: '2.8' },
    { ...settings, nativeVersion: '02.8.2' },
    { ...settings, nativeVersion: '2.8.2-beta' },
    { ...settings, nativeVersion: '2.8.2\n' },
    { ...settings, firstFixedVersion: '2.8.3\n' },
    { ...settings, nativeVersion: '2.8.9999999999999999999' },
    { ...settings, firstFixedVersion: '2.8.2' },
    { ...settings, firstFixedVersion: '2.8.1' },
    { ...settings, firstFixedVersion: '2.8.3-beta' },
    { ...settings, reason: 'x'.repeat(1001) },
    { ...settings, unexpected: true },
  ])('rejects malformed versions, unsafe fixes and oversized notes: %j', async (input) => {
    await expect(save(input)).rejects.toThrow();
    expect(await db.select().from(dbSchema.nativeReleasePolicies)).toEqual([]);
  });

  it('normalizes blank notes and rate-limits both administrative operations', async () => {
    const limiter = vi.spyOn(rateHelpers, 'applyRateLimit');
    try {
      const saved = await save({ ...settings, reason: '   ' });
      expect(saved.reason).toBeNull();
      await nativeReleasePolicyQueries.adminNativeReleasePolicies(null, {}, context(ADMIN));
      expect(limiter).toHaveBeenCalledWith(
        expect.objectContaining({ userId: ADMIN }),
        30,
        'adminSetNativeReleasePolicy',
      );
      expect(limiter).toHaveBeenCalledWith(
        expect.objectContaining({ userId: ADMIN }),
        60,
        'adminNativeReleasePolicies',
      );
    } finally {
      limiter.mockRestore();
    }
  });
});

describe('public advice reads of native release settings', () => {
  it('targets the exact version and platform without returning internal reason or actor', async () => {
    await save();
    const advice = await readNativeReleaseAdvicePolicy('ios', '2.8.2', '2.8.3');
    expect(advice).toEqual({ installedBad: true, firstFixedVersion: '2.8.3', targetBad: false });
    expect(advice).not.toHaveProperty('reason');
    expect(advice).not.toHaveProperty('setBy');
    expect(await readNativeReleaseAdvicePolicy('android', '2.8.2', '2.8.3')).toEqual({
      installedBad: false,
      firstFixedVersion: null,
      targetBad: false,
    });
    expect(await readNativeReleaseAdvicePolicy('ios', '2.8.1', '2.8.3')).toEqual({
      installedBad: false,
      firstFixedVersion: null,
      targetBad: false,
    });
  });

  it('blocks an active bad target and restores advice eligibility when cleared', async () => {
    await save();
    expect((await readNativeReleaseAdvicePolicy('ios', '2.7.0', '2.8.2')).targetBad).toBe(true);
    await save({ ...settings, bad: false });
    expect(await readNativeReleaseAdvicePolicy('ios', '2.7.0', '2.8.2')).toEqual({
      installedBad: false,
      firstFixedVersion: null,
      targetBad: false,
    });
  });

  it('ignores unrelated bad rows and fails closed for a malformed relevant row', async () => {
    await db
      .insert(dbSchema.nativeReleasePolicies)
      .values({ platform: 'ios', nativeVersion: '2.8.2', bad: true, firstFixedVersion: '2.8.1' });
    expect(await readNativeReleaseAdvicePolicy('ios', '2.7.0', '2.8.3')).toEqual({
      installedBad: false,
      firstFixedVersion: null,
      targetBad: false,
    });
    await expect(readNativeReleaseAdvicePolicy('ios', '2.8.2', '2.8.3')).rejects.toThrow(
      'Invalid native release policy',
    );
    await db
      .update(dbSchema.nativeReleasePolicies)
      .set({ bad: false })
      .where(
        and(
          eq(dbSchema.nativeReleasePolicies.platform, 'ios'),
          eq(dbSchema.nativeReleasePolicies.nativeVersion, '2.8.2'),
        ),
      );
    expect(await readNativeReleaseAdvicePolicy('ios', '2.8.2', '2.8.3')).toEqual({
      installedBad: false,
      firstFixedVersion: null,
      targetBad: false,
    });
  });
});
