import { eq, and, sql, ilike, inArray, notInArray, or } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { blockedWithViewerCondition } from '@boardsesh/db/queries';
import { setterNamesOf } from '../../../services/block-checks';
import { notBlockedCondition } from '../../../services/privacy';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { SearchUsersInputSchema } from '../../../validation/schemas';

/**
 * Unified search for users and setters
 */
export async function searchUsersAndSetters(
  _: unknown,
  { input }: { input: { query: string; boardType?: string; limit?: number; offset?: number } },
  ctx: ConnectionContext,
) {
  await applyRateLimit(ctx, 20, 'searchUsersAndSetters');

  const validatedInput = validateInput(SearchUsersInputSchema, input, 'input');
  const query = validatedInput.query;
  const limit = validatedInput.limit ?? 20;
  const offset = validatedInput.offset ?? 0;

  const viewerId = ctx.isAuthenticated ? ctx.userId : null;
  const escapedQuery = query.replace(/[%_\\]/g, '\\$&');
  const searchPattern = `%${escapedQuery}%`;
  const prefixPattern = `${escapedQuery}%`;

  // 1. Search Boardsesh users (same as existing searchUsers)
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const thirtyDaysAgoIso = thirtyDaysAgo.toISOString();

  const userResults = await db
    .select({
      id: dbSchema.users.id,
      name: dbSchema.users.name,
      image: dbSchema.users.image,
      displayName: dbSchema.userProfiles.displayName,
      avatarUrl: dbSchema.userProfiles.avatarUrl,
      followerCount: sql<number>`(select count(*)::int from user_follows where following_id = ${dbSchema.users.id})`,
      followingCount: sql<number>`(select count(*)::int from user_follows where follower_id = ${dbSchema.users.id})`,
      recentAscentCount: sql<number>`(select count(*)::int from boardsesh_ticks where user_id = ${dbSchema.users.id} and created_at > ${thirtyDaysAgoIso})`,
      isFollowedByMe:
        ctx.isAuthenticated && ctx.userId
          ? sql<boolean>`exists(select 1 from user_follows where follower_id = ${ctx.userId} and following_id = ${dbSchema.users.id})`
          : sql<boolean>`false`,
    })
    .from(dbSchema.users)
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
    .where(
      and(
        or(ilike(dbSchema.userProfiles.displayName, searchPattern), ilike(dbSchema.users.name, searchPattern)),
        notBlockedCondition(dbSchema.users.id, viewerId),
      ),
    )
    .orderBy(
      sql`case when ${dbSchema.userProfiles.displayName} ilike ${prefixPattern} or ${dbSchema.users.name} ilike ${prefixPattern} then 0 else 1 end`,
      sql`(select count(*)::int from boardsesh_ticks where user_id = ${dbSchema.users.id} and created_at > ${thirtyDaysAgoIso}) DESC`,
    )
    .limit(limit + offset);

  // 2. Search setters from board_climbs
  const setterResults = await db
    .select({
      setterUsername: dbSchema.boardClimbs.setterUsername,
      boardTypes: sql<string[]>`array_agg(DISTINCT ${dbSchema.boardClimbs.boardType})`,
      climbCount: sql<number>`count(DISTINCT ${dbSchema.boardClimbs.uuid})::int`,
    })
    .from(dbSchema.boardClimbs)
    .where(
      and(
        ilike(dbSchema.boardClimbs.setterUsername, searchPattern),
        sql`${dbSchema.boardClimbs.setterUsername} IS NOT NULL`,
        // Same visibility rule the profile answers on. Without it search
        // offers a setter whose whole catalogue is drafts, with a climb count
        // that includes them, and the tap lands on a 404.
        eq(dbSchema.boardClimbs.isListed, true),
        eq(dbSchema.boardClimbs.isDraft, false),
        // Someone in a block with the viewer is not found by their setter name
        // either. Their account row, which would have stood in for it, is gone.
        viewerId
          ? notInArray(
              dbSchema.boardClimbs.setterUsername,
              setterNamesOf((userIdColumn) => blockedWithViewerCondition(userIdColumn, viewerId)),
            )
          : undefined,
      ),
    )
    .groupBy(dbSchema.boardClimbs.setterUsername)
    .orderBy(sql`count(DISTINCT ${dbSchema.boardClimbs.uuid}) DESC`)
    .limit(limit + offset);

  // 3. Get linked usernames to de-duplicate
  const linkedUsernames = new Set<string>();
  if (userResults.length > 0) {
    const userIds = userResults.map((r) => r.id);
    const mappings = await db
      .select({
        userId: dbSchema.userBoardMappings.userId,
        boardUsername: dbSchema.userBoardMappings.boardUsername,
      })
      .from(dbSchema.userBoardMappings)
      .where(inArray(dbSchema.userBoardMappings.userId, userIds));

    for (const m of mappings) {
      if (m.boardUsername) {
        linkedUsernames.add(m.boardUsername);
      }
    }
  }

  // 4. Check isFollowedByMe for setter results
  let setterFollowedSet = new Set<string>();
  if (ctx.isAuthenticated && ctx.userId && setterResults.length > 0) {
    const setterUsernames = setterResults.map((r) => r.setterUsername).filter((u): u is string => u !== null);
    if (setterUsernames.length > 0) {
      const followedSetters = await db
        .select({ setterUsername: dbSchema.setterFollows.setterUsername })
        .from(dbSchema.setterFollows)
        .where(
          and(
            eq(dbSchema.setterFollows.followerId, ctx.userId),
            inArray(dbSchema.setterFollows.setterUsername, setterUsernames),
          ),
        );
      setterFollowedSet = new Set(followedSetters.map((f) => f.setterUsername));
    }
  }

  // 5. Build unified results
  const results: Array<{
    user?: {
      id: string;
      displayName?: string;
      avatarUrl?: string;
      followerCount: number;
      followingCount: number;
      isFollowedByMe: boolean;
    };
    setter?: {
      username: string;
      climbCount: number;
      boardTypes: string[];
      isFollowedByMe: boolean;
    };
    recentAscentCount: number;
    matchReason?: string;
  }> = [];

  // Add user results
  for (const row of userResults) {
    results.push({
      user: {
        id: row.id,
        displayName: row.displayName || row.name || undefined,
        avatarUrl: row.avatarUrl || row.image || undefined,
        followerCount: Number(row.followerCount ?? 0),
        followingCount: Number(row.followingCount ?? 0),
        isFollowedByMe: Boolean(row.isFollowedByMe),
      },
      recentAscentCount: Number(row.recentAscentCount ?? 0),
      matchReason: 'name match',
    });
  }

  // Add setter results (de-duplicated)
  for (const row of setterResults) {
    if (!row.setterUsername || linkedUsernames.has(row.setterUsername)) {
      continue;
    }
    results.push({
      setter: {
        username: row.setterUsername,
        climbCount: Number(row.climbCount),
        boardTypes: row.boardTypes || [],
        isFollowedByMe: setterFollowedSet.has(row.setterUsername),
      },
      recentAscentCount: 0,
      matchReason: 'setter match',
    });
  }

  // Sort: users first (by ascent count), then setters (by climb count)
  results.sort((a, b) => {
    if (a.user && !b.user) {
      return -1;
    }
    if (!a.user && b.user) {
      return 1;
    }
    if (a.user && b.user) {
      return b.recentAscentCount - a.recentAscentCount;
    }
    if (a.setter && b.setter) {
      return b.setter.climbCount - a.setter.climbCount;
    }
    return 0;
  });

  const paginatedResults = results.slice(offset, offset + limit);

  return {
    results: paginatedResults,
    totalCount: results.length,
    hasMore: offset + paginatedResults.length < results.length,
  };
}
