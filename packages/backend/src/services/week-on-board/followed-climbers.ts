import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SerialPlanDb } from '@boardsesh/db/queries';
import { boardClimbAliases, boardseshTicks, userFollows, userProfiles, users } from '@boardsesh/db/schema';
import type { ClimbVideoClimber } from '@boardsesh/shared-schema/generated';
import { accountFields, describeClimber } from '../../graphql/resolvers/climb-videos/list';
import { tickPrivacyCondition } from '../../graphql/resolvers/shared/activity-privacy';

/** The most followed climbers named on one climb. The count has them all. */
export const FOLLOWED_CLIMBERS_MAX = 3;

export type FollowedClimbers = { count: number; climbers: ClimbVideoClimber[] };

/**
 * Which climbers the viewer follows logged each of `climbUuids` (canonical uuids of one
 * board type), a send or a try, latest first. Only logs the viewer may read count, so
 * privacy and blocks apply to the number too: it is about people the viewer knows.
 */
export async function followedClimbersOnClimbs(
  viewerId: string,
  boardType: string,
  climbUuids: string[],
  executor: SerialPlanDb,
): Promise<Map<string, FollowedClimbers>> {
  if (climbUuids.length === 0) {
    return new Map();
  }
  const loggedAs = await executor
    .select({ aliasUuid: boardClimbAliases.aliasUuid, canonicalUuid: boardClimbAliases.canonicalUuid })
    .from(boardClimbAliases)
    .where(and(eq(boardClimbAliases.boardType, boardType), inArray(boardClimbAliases.canonicalUuid, climbUuids)));
  const canonicalByUuid = new Map([
    ...climbUuids.map((uuid) => [uuid, uuid] as const),
    ...loggedAs.map(({ aliasUuid, canonicalUuid }) => [aliasUuid, canonicalUuid] as const),
  ]);

  const latestLog = sql<string>`max(${boardseshTicks.climbedAt})`;
  const rows = await executor
    .select({ climbUuid: boardseshTicks.climbUuid, climber: accountFields })
    .from(boardseshTicks)
    .innerJoin(
      userFollows,
      and(eq(userFollows.followingId, boardseshTicks.userId), eq(userFollows.followerId, viewerId)),
    )
    .innerJoin(users, eq(users.id, boardseshTicks.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(
      and(
        inArray(boardseshTicks.climbUuid, [...canonicalByUuid.keys()]),
        eq(boardseshTicks.boardType, boardType),
        tickPrivacyCondition(viewerId),
      ),
    )
    .groupBy(boardseshTicks.climbUuid, users.id, userProfiles.userId)
    .orderBy(sql`${latestLog} DESC`, users.id);

  const climbersByClimb = new Map<string, Map<string, ClimbVideoClimber>>();
  for (const { climbUuid, climber } of rows) {
    const canonicalUuid = canonicalByUuid.get(climbUuid)!;
    const climbers = climbersByClimb.get(canonicalUuid) ?? new Map<string, ClimbVideoClimber>();
    // Latest first, so a second row, for the climb's other uuid, moves nobody.
    if (!climbers.has(climber.id)) {
      climbers.set(climber.id, describeClimber(climber));
    }
    climbersByClimb.set(canonicalUuid, climbers);
  }
  return new Map(
    [...climbersByClimb].map(([climbUuid, climbers]) => [
      climbUuid,
      { count: climbers.size, climbers: [...climbers.values()].slice(0, FOLLOWED_CLIMBERS_MAX) },
    ]),
  );
}
