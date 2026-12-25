import { and, count, desc, eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { notBlockedCondition } from '../../../services/privacy';

/**
 * One page of a gym's staff list. `hideBlocksOf` is a visitor whose blocks
 * apply: they and the people in a block with them do not meet here. Someone who
 * runs the gym passes null and always sees everyone who can edit it.
 */
export async function listGymMembers(
  gymId: number,
  { limit, offset, hideBlocksOf }: { limit: number; offset: number; hideBlocksOf: string | null },
) {
  const shownMembers = and(
    eq(dbSchema.gymMembers.gymId, gymId),
    notBlockedCondition(dbSchema.gymMembers.userId, hideBlocksOf),
  );

  const [countResult] = await db.select({ count: count() }).from(dbSchema.gymMembers).where(shownMembers);

  const totalCount = Number(countResult?.count || 0);

  const members = await db
    .select({
      userId: dbSchema.gymMembers.userId,
      role: dbSchema.gymMembers.role,
      createdAt: dbSchema.gymMembers.createdAt,
      displayName: dbSchema.userProfiles.displayName,
      avatarUrl: dbSchema.userProfiles.avatarUrl,
      userName: dbSchema.users.name,
      userImage: dbSchema.users.image,
    })
    .from(dbSchema.gymMembers)
    .leftJoin(dbSchema.users, eq(dbSchema.gymMembers.userId, dbSchema.users.id))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.gymMembers.userId, dbSchema.userProfiles.userId))
    .where(shownMembers)
    .orderBy(desc(dbSchema.gymMembers.createdAt), dbSchema.gymMembers.id)
    .limit(limit)
    .offset(offset);

  return {
    members: members.map((member) => ({
      userId: member.userId,
      displayName: member.displayName || member.userName || undefined,
      avatarUrl: member.avatarUrl || member.userImage || undefined,
      role: member.role,
      createdAt: member.createdAt.toISOString(),
    })),
    totalCount,
    hasMore: offset + members.length < totalCount,
  };
}
