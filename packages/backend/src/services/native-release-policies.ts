import { and, desc, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { rolesGrantAdmin } from '@boardsesh/community-roles';
import {
  compareNumericVersions,
  parseNumericVersion,
  type MobileStorePlatform,
} from '@boardsesh/shared-schema/mobile-store-release';
import type { NativeReleasePolicy } from '@boardsesh/shared-schema/native-release-policy';
import { communityRoles, nativeReleasePolicies } from '@boardsesh/db/schema';
import { db } from '../db/client';

function isCanonicalNativeVersion(version: string): boolean {
  return parseNumericVersion(version)?.join('.') === version;
}

const NumericVersionSchema = z.string().max(50).refine(isCanonicalNativeVersion, {
  message: 'Use a numeric native version such as 2.8.3',
});

export const SetNativeReleasePolicyInputSchema = z
  .object({
    platform: z.enum(['ios', 'android']),
    nativeVersion: NumericVersionSchema,
    bad: z.boolean(),
    firstFixedVersion: NumericVersionSchema.nullish().transform((version) => version ?? null),
    reason: z
      .string()
      .trim()
      .max(1000)
      .nullish()
      .transform((reason) => reason || null),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.firstFixedVersion && compareNumericVersions(input.firstFixedVersion, input.nativeVersion) !== 1) {
      context.addIssue({
        code: 'custom',
        path: ['firstFixedVersion'],
        message: 'The fixed version must be newer than the affected native version',
      });
    }
  });

function projectPolicy(row: typeof nativeReleasePolicies.$inferSelect): NativeReleasePolicy {
  if (row.platform !== 'ios' && row.platform !== 'android') throw new Error('Invalid native release policy platform');
  return {
    ...row,
    platform: row.platform,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listNativeReleasePolicies(): Promise<NativeReleasePolicy[]> {
  const rows = await db
    .select()
    .from(nativeReleasePolicies)
    .orderBy(
      desc(nativeReleasePolicies.updatedAt),
      nativeReleasePolicies.platform,
      nativeReleasePolicies.nativeVersion,
    );
  return rows.map(projectPolicy);
}

/** Role rows stay locked until the settings write commits, including direct service callers. */
export async function setNativeReleasePolicy(actorId: string, input: unknown): Promise<NativeReleasePolicy> {
  const settings = SetNativeReleasePolicyInputSchema.parse(input);
  return db.transaction(async (transaction) => {
    const roles = await transaction
      .select({ role: communityRoles.role, boardType: communityRoles.boardType })
      .from(communityRoles)
      .where(eq(communityRoles.userId, actorId))
      .orderBy(communityRoles.id)
      .for('share');
    if (!rolesGrantAdmin(roles)) throw new Error('Global admin role required for native release settings');
    const [saved] = await transaction
      .insert(nativeReleasePolicies)
      .values({ ...settings, setBy: actorId })
      .onConflictDoUpdate({
        target: [nativeReleasePolicies.platform, nativeReleasePolicies.nativeVersion],
        set: { ...settings, setBy: actorId, updatedAt: new Date() },
      })
      .returning();
    if (!saved) throw new Error('Native release policy was not saved');
    return projectPolicy(saved);
  });
}

export type NativeReleaseAdvicePolicy = {
  installedBad: boolean;
  firstFixedVersion: string | null;
  targetBad: boolean;
};

/** Select only relevant active rows and never load private notes into public release advice. */
export async function readNativeReleaseAdvicePolicy(
  platform: MobileStorePlatform,
  nativeVersion: string,
  targetVersion: string,
): Promise<NativeReleaseAdvicePolicy> {
  const rows = await db
    .select({
      platform: nativeReleasePolicies.platform,
      nativeVersion: nativeReleasePolicies.nativeVersion,
      bad: nativeReleasePolicies.bad,
      firstFixedVersion: nativeReleasePolicies.firstFixedVersion,
    })
    .from(nativeReleasePolicies)
    .where(
      and(
        eq(nativeReleasePolicies.platform, platform),
        eq(nativeReleasePolicies.bad, true),
        or(
          eq(nativeReleasePolicies.nativeVersion, nativeVersion),
          eq(nativeReleasePolicies.nativeVersion, targetVersion),
        ),
      ),
    );
  const result: NativeReleaseAdvicePolicy = { installedBad: false, firstFixedVersion: null, targetBad: false };
  for (const row of rows) {
    if (
      row.platform !== platform ||
      row.bad !== true ||
      !isCanonicalNativeVersion(row.nativeVersion) ||
      (row.firstFixedVersion !== null &&
        (!isCanonicalNativeVersion(row.firstFixedVersion) ||
          compareNumericVersions(row.firstFixedVersion, row.nativeVersion) !== 1))
    ) {
      throw new Error('Invalid native release policy');
    }
    if (row.nativeVersion === targetVersion) result.targetBad = true;
    if (row.nativeVersion === nativeVersion) {
      result.installedBad = true;
      result.firstFixedVersion = row.firstFixedVersion;
    }
  }
  return result;
}
