import { and, asc, desc, eq, max, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoClimber, GymToday } from '@boardsesh/shared-schema/generated';
import { boardseshTicks, userBoards, userProfiles, users } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { visibleActivityUserIdsByBoard } from '../../../services/privacy';
import { UUIDSchema } from '../../../validation/schemas';
import { describeClimber } from '../climb-videos/list';
import { tickPrivacyCondition } from '../shared/activity-privacy';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { gymBoardListingConditions } from './gym-discovery-filters';
import { resolveCanonicalGymByUuid, viewerCanSeeGym } from './gyms';

/** A rolling day, as `boardLeaderboard` reads its "day" period. */
export const GYM_TODAY_WINDOW_HOURS = 24;
export const GYM_TODAY_CLIMBERS_MAX = 8;
/** How many (climber, board) rows, latest first, are checked for a name. Every row still counts. */
export const GYM_TODAY_NAMING_CANDIDATES = 200;

/**
 * One row per climber and board with a log the viewer may read, latest first.
 * The boards come from `user_boards_gym_idx`, then each is one range of
 * `boardsesh_ticks_board_climbed_at_idx`. `climbed_at` is a naive timestamp
 * holding UTC. The upper bound keeps out logs dated in the future.
 *
 * Only boards a climber would find listed at the gym, for staff too: any climber
 * can link their own wall to a gym, and a private or unlisted one stays out.
 */
export function gymTodayRows(gymId: number, viewerId: string | undefined) {
  const lastClimbedAt = max(boardseshTicks.climbedAt);
  return db
    .select({
      boardId: userBoards.id,
      id: users.id,
      name: users.name,
      image: users.image,
      displayName: userProfiles.displayName,
      avatarUrl: userProfiles.avatarUrl,
      sendCount: sql<number>`(count(*) FILTER (WHERE ${boardseshTicks.status} IN ('flash', 'send')))::int`,
    })
    .from(boardseshTicks)
    .innerJoin(userBoards, eq(userBoards.id, boardseshTicks.boardId))
    .innerJoin(users, eq(users.id, boardseshTicks.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(
      and(
        eq(userBoards.gymId, gymId),
        ...gymBoardListingConditions(viewerId),
        sql`${boardseshTicks.climbedAt} >= (now() AT TIME ZONE 'UTC') - make_interval(hours => ${GYM_TODAY_WINDOW_HOURS}::int)`,
        sql`${boardseshTicks.climbedAt} <= (now() AT TIME ZONE 'UTC')`,
        tickPrivacyCondition(viewerId),
      ),
    )
    .groupBy(userBoards.id, users.id, userProfiles.userId)
    .orderBy(desc(lastClimbedAt), asc(users.id), asc(userBoards.id));
}

/**
 * The climbers to name, latest log first. A name needs a board on which this
 * viewer may see it: a climber who stays anonymous on boards they don't own is
 * named only through a board of their own. Blocks are part of the same rule.
 */
async function namedClimbers(
  rows: Awaited<ReturnType<typeof gymTodayRows>>,
  viewerId: string | undefined,
): Promise<ClimbVideoClimber[]> {
  const candidates = rows.slice(0, GYM_TODAY_NAMING_CANDIDATES);
  const visible = await visibleActivityUserIdsByBoard(
    candidates.map(({ id, boardId }) => ({ userIds: [id], onBoard: { boardId } })),
    viewerId,
  );
  const named = new Map<string, ClimbVideoClimber>();
  candidates.forEach((row, index) => {
    if (named.size < GYM_TODAY_CLIMBERS_MAX && !named.has(row.id) && visible[index].has(row.id)) {
      named.set(row.id, describeClimber(row));
    }
  });
  return [...named.values()];
}

export const gymTodayQueries = {
  /** Who climbed at the gym in the last day (docs/analytics/gym-reporting.md#climbed-here-today). */
  gymToday: async (_: unknown, { gymUuid }: { gymUuid: string }, ctx: ConnectionContext): Promise<GymToday> => {
    await applyRateLimit(ctx, 30, 'gymToday');
    validateInput(UUIDSchema, gymUuid, 'gymUuid');
    const viewerId = ctx.isAuthenticated ? ctx.userId : undefined;
    const gym = await resolveCanonicalGymByUuid(gymUuid);
    // One answer for both, so a uuid never confirms that a private gym exists.
    if (!gym || !(await viewerCanSeeGym(gym, viewerId))) {
      throw new GraphQLError('Gym not found', { extensions: { code: 'NOT_FOUND' } });
    }
    const rows = await gymTodayRows(gym.id, viewerId);
    return {
      climberCount: new Set(rows.map((row) => row.id)).size,
      sendCount: rows.reduce((total, row) => total + row.sendCount, 0),
      climbers: await namedClimbers(rows, viewerId),
      windowHours: GYM_TODAY_WINDOW_HOURS,
    };
  },
};
