import { and, eq, inArray, or } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { extractInstagramHandle } from '@boardsesh/shared-schema';
import { betaPrivacyCondition } from '../shared/beta-privacy';

/**
 * Which of these climbs carry a beta video of THIS user's — created by them,
 * matching their Instagram handle (legacy synced rows have tick_uuid NULL), or
 * directly attached to one of the given ticks. Ownership mirrors userBetaLinks
 * (the profile beta shelf). One profile lookup + one links query per call.
 * Returns `boardType:climbUuid` keys.
 */
export async function fetchUserBetaClimbKeys(
  userId: string,
  climbUuids: string[],
  tickUuids: string[],
  viewerId?: string | null,
): Promise<Set<string>> {
  if (climbUuids.length === 0) {
    return new Set();
  }
  const profileRows = await db
    .select({ instagramUrl: dbSchema.userProfiles.instagramUrl })
    .from(dbSchema.userProfiles)
    .where(eq(dbSchema.userProfiles.userId, userId))
    .limit(1);
  const igHandle = extractInstagramHandle(profileRows[0]?.instagramUrl ?? null);
  // createdByUserId is unconditional, so this array is never empty — or()
  // always gets at least one condition (single-arg or() is valid but don't
  // let a refactor remove the guaranteed first element).
  const ownershipConditions = [
    eq(dbSchema.boardBetaLinks.createdByUserId, userId),
    ...(tickUuids.length > 0 ? [inArray(dbSchema.boardBetaLinks.tickUuid, tickUuids)] : []),
    ...(igHandle ? [eq(dbSchema.boardBetaLinks.foreignUsername, igHandle)] : []),
  ];
  const betaLinkRows = await db
    .select({ boardType: dbSchema.boardBetaLinks.boardType, climbUuid: dbSchema.boardBetaLinks.climbUuid })
    .from(dbSchema.boardBetaLinks)
    .where(
      and(
        inArray(dbSchema.boardBetaLinks.climbUuid, climbUuids),
        or(...ownershipConditions),
        betaPrivacyCondition(viewerId),
      ),
    );
  return new Set(betaLinkRows.map((row) => `${row.boardType}:${row.climbUuid}`));
}
