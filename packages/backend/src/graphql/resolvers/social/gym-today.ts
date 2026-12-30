import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoClimber, GymToday } from '@boardsesh/shared-schema/generated';
import { boardseshTicks, userBoards, userProfiles, users } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { visibleActivityUserIds } from '../../../services/privacy';
import { UUIDSchema } from '../../../validation/schemas';
import { describeClimber } from '../climb-videos/list';
import { tickPrivacyCondition } from '../shared/activity-privacy';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { gymBoardListingConditions } from './gym-discovery-filters';
import { readReportingGymIds, type GymReportingTransaction } from './gym-reporting';
import { resolveCanonicalGymByUuid, viewerCanSeeGym } from './gyms';

/** A rolling day, as `boardLeaderboard` reads its "day" period. */
export const GYM_TODAY_WINDOW_HOURS = 24;
export const GYM_TODAY_CLIMBERS_MAX = 8;
/** How many climbers, latest first, are checked for a name. Everyone still counts. */
export const GYM_TODAY_NAMING_CANDIDATES = 200;

/**
 * One row per climber with a public log at the gym, latest first. The same for
 * every viewer: no viewer reaches this query, so a block or a follow never
 * moves the counts.
 *
 * A log is at the gym by the Gym Insights rule (`reportingTickSourceSql`): made
 * in Boardsesh, on a board something identified (its uuid, the connected board,
 * the session's wall or an edit), and at this gym or one merged into it when it
 * was logged. `saveTick` files a log it cannot place under the climber's own
 * board with the same setup, which says nothing about where they were, and
 * leaves the attribution empty.
 *
 * Each board is one range of `boardsesh_ticks_board_climbed_at_idx`.
 * `climbed_at` is a naive timestamp holding UTC, and the upper bound keeps out
 * logs dated in the future. Only boards a climber would find listed at the gym
 * count, for staff too.
 */
export function gymTodayRows(executor: Pick<GymReportingTransaction, 'select'>, gymId: number, gymIds: number[]) {
  const ticks = boardseshTicks;
  return executor
    .select({
      id: users.id,
      name: users.name,
      image: users.image,
      displayName: userProfiles.displayName,
      avatarUrl: userProfiles.avatarUrl,
      sendCount: sql<number>`(count(*) FILTER (WHERE ${ticks.status} IN ('flash', 'send')))::int`,
    })
    .from(ticks)
    .innerJoin(userBoards, and(eq(userBoards.id, ticks.boardId), eq(userBoards.boardType, ticks.boardType)))
    .innerJoin(users, eq(users.id, ticks.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(
      and(
        eq(userBoards.gymId, gymId),
        ...gymBoardListingConditions(),
        eq(ticks.origin, 'native'),
        inArray(ticks.reportingAttribution, ['uuid', 'presence', 'session', 'edit']),
        eq(ticks.reportingBoardId, ticks.boardId),
        inArray(ticks.reportingGymId, gymIds),
        sql`${ticks.climbedAt} >= (now() AT TIME ZONE 'UTC') - make_interval(hours => ${GYM_TODAY_WINDOW_HOURS}::int)`,
        sql`${ticks.climbedAt} <= (now() AT TIME ZONE 'UTC')`,
        tickPrivacyCondition(null),
      ),
    )
    .groupBy(users.id, userProfiles.userId)
    .orderBy(desc(max(ticks.climbedAt)), asc(users.id));
}

type GymTodayRow = Awaited<ReturnType<typeof gymTodayRows>>[number];

/** Under a 2-second statement timeout, as the gym picks read is. */
async function readGymToday(gymId: number): Promise<GymTodayRow[]> {
  try {
    return await db.transaction(
      async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '2000ms'`);
        return gymTodayRows(tx, gymId, await readReportingGymIds(tx, gymId));
      },
      { accessMode: 'read only' },
    );
  } catch (error) {
    const failure = error as { code?: string; cause?: { code?: string } } | null;
    if ((failure?.code ?? failure?.cause?.code) === '57014') {
      throw new GraphQLError('This gym is busy. Try again in a moment.', {
        extensions: { code: 'TEMPORARILY_UNAVAILABLE' },
      });
    }
    throw error;
  }
}

/**
 * The climbers this viewer may see by name, latest log first. Blocks and account
 * privacy are part of the rule. No board is given on purpose: a climber who
 * stays anonymous on boards they don't own then reads as anonymous everywhere
 * but to themself, also when they own a board at this gym.
 */
async function namedClimbers(rows: GymTodayRow[], viewerId: string | undefined): Promise<ClimbVideoClimber[]> {
  const candidates = rows.slice(0, GYM_TODAY_NAMING_CANDIDATES);
  const visible = await visibleActivityUserIds(
    candidates.map(({ id }) => id),
    viewerId,
    { boardId: null },
  );
  return candidates
    .filter(({ id }) => visible.has(id))
    .slice(0, GYM_TODAY_CLIMBERS_MAX)
    .map(describeClimber);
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
    const rows = await readGymToday(gym.id);
    return {
      climberCount: rows.length,
      sendCount: rows.reduce((total, row) => total + row.sendCount, 0),
      climbers: await namedClimbers(rows, viewerId),
      windowHours: GYM_TODAY_WINDOW_HOURS,
    };
  },
};
