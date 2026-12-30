import { and, eq, exists, gt, inArray, isNull, ne, notExists, or, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymListingState, GymNotice } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { gymNoticesEnabledNow } from '../../../../services/gym-notices-flag';
import { notBlockedCondition } from '../../../../services/privacy';
import { UUIDSchema } from '../../../../validation/schemas';
import { SYSTEM_BOARD_OWNER_ID } from '../../board-presence/shared';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { ownerHoldsClaimOrHandoverColumn } from '../gym-run-by-staff';
import { resolveCanonicalGymByUuid, userCanEditGym, viewerCanSeeGym } from '../gyms';

const { gymMembers, gymNoticeReports, gymNotices, gyms } = dbSchema;

type Executor = typeof db | DbTransaction;

/**
 * The gym in the outer query is run by its staff (`listingState` RUN_BY_GYM). Only such a gym has a
 * notice: nobody speaks for an unclaimed one, nor for one that a climber put on the map.
 */
export const isRunByItsStaff = () => and(ne(gyms.ownerId, SYSTEM_BOARD_OWNER_ID), ownerHoldsClaimOrHandoverColumn());

/** Rows of `gym_members` that make somebody staff of the gym in the outer query. */
export const staffMembership = (executor: Executor, userId: string) =>
  exists(
    executor
      .select({ one: sql`1` })
      .from(gymMembers)
      .where(
        and(
          eq(gymMembers.gymId, gyms.id),
          eq(gymMembers.userId, userId),
          inArray(gymMembers.role, ['admin', 'editor']),
        ),
      ),
  );

/** Whether the gym is run by its staff, and whether this is one of them. Our own admins are not. */
export async function readStanding(gymId: number, userId: string, executor: Executor = db) {
  const [standing] = await executor
    .select({
      isRunByStaff: sql<boolean>`(${isRunByItsStaff()}) IS TRUE`,
      isStaff: sql<boolean>`(${or(eq(gyms.ownerId, userId), staffMembership(executor, userId))}) IS TRUE`,
    })
    .from(gyms)
    .where(eq(gyms.id, gymId));
  return standing ?? { isRunByStaff: false, isStaff: false };
}

/** The notice that is up at this gym, for this viewer. Ask first whether they may see the gym. */
export async function readNotice(
  gymId: number,
  { viewerId, canEdit }: { viewerId: string | null; canEdit: boolean },
  executor: Executor = db,
): Promise<GymNotice | null> {
  // Staff see what their gym says, also when a colleague wrote it who is in a block with
  // them. Otherwise they would replace a notice they never knew was there.
  const forClimbers =
    viewerId && !canEdit
      ? and(
          notBlockedCondition(gymNotices.authorUserId, viewerId),
          notExists(
            executor
              .select({ one: sql`1` })
              .from(gymNoticeReports)
              .where(and(eq(gymNoticeReports.noticeId, gymNotices.id), eq(gymNoticeReports.reporterId, viewerId))),
          ),
        )
      : undefined;
  const [found] = await executor
    .select({
      notice: gymNotices,
      gymUuid: gyms.uuid,
    })
    .from(gymNotices)
    .innerJoin(gyms, eq(gyms.id, gymNotices.gymId))
    .where(
      and(
        eq(gymNotices.gymId, gymId),
        isNull(gymNotices.removedAt),
        gt(gymNotices.expiresAt, new Date()),
        isRunByItsStaff(),
        forClimbers,
      ),
    );
  if (!found) {
    return null;
  }
  const { notice, gymUuid } = found;
  return {
    uuid: notice.id,
    gymUuid,
    body: notice.body,
    createdAt: notice.createdAt.toISOString(),
    expiresAt: notice.expiresAt.toISOString(),
    postedByStaff: notice.postedByStaff,
    viewerCanRemove: canEdit,
  };
}

const viewerOf = (ctx: ConnectionContext) => (ctx.isAuthenticated && ctx.userId ? ctx.userId : null);

export const gymNoticeQuery = async (
  _: unknown,
  { gymUuid }: { gymUuid: string },
  ctx: ConnectionContext,
): Promise<GymNotice | null> => {
  await applyRateLimit(ctx, 60, 'gym-notice');
  validateInput(UUIDSchema, gymUuid, 'gymUuid');
  if (!gymNoticesEnabledNow()) {
    return null;
  }
  const viewerId = viewerOf(ctx);
  const gym = await resolveCanonicalGymByUuid(gymUuid);
  if (!gym || !(await viewerCanSeeGym(gym, viewerId))) {
    return null;
  }
  const canEdit = viewerId !== null && (await userCanEditGym(gym, viewerId));
  return readNotice(gym.id, { viewerId, canEdit });
};

/** `enrichGym` has worked out the last two for the viewer already. `myRole` is `admin` for the owner. */
type GymParent = { uuid: string; listingState?: GymListingState; myRole?: string | null };

export const gymNoticeFieldResolvers = {
  viewerCanPostGymNotice: async (
    { uuid, listingState, myRole }: GymParent,
    _args: unknown,
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    const viewerId = viewerOf(ctx);
    if (!viewerId || !gymNoticesEnabledNow()) {
      return false;
    }
    if (listingState !== undefined && myRole !== undefined) {
      return listingState === 'RUN_BY_GYM' && (myRole === 'admin' || myRole === 'editor');
    }
    const gym = await resolveCanonicalGymByUuid(uuid);
    if (!gym) {
      return false;
    }
    const { isRunByStaff, isStaff } = await readStanding(gym.id, viewerId);
    return isRunByStaff && isStaff;
  },
};
