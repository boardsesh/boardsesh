import { and, eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymGuestWifi, GymListingState } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { gymGuestWifiEnabledNow } from '../../../../services/gym-guest-wifi-flag';
import { notBlockedCondition } from '../../../../services/privacy';
import { UUIDSchema } from '../../../../validation/schemas';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { gymClaimProbationEndsAt } from '../gym-claim-guardrails';
import { isRunByItsStaff, readStanding } from '../gym-notices/read';
import { resolveCanonicalGymByUuid, userCanEditGym, viewerCanSeeGym } from '../gyms';
import { PASSWORD_ACCESS } from './network';

const { gymGuestWifi, gyms } = dbSchema;

type Executor = typeof db | DbTransaction;
type Viewer = { viewerId: string; canEdit: boolean };

/**
 * The network this viewer may know about, in a query that joins `gyms`. Ask first
 * whether they may see the gym. The password's read has the same condition.
 *
 * Whoever can edit the gym sees it also when they are in a block with whoever saved
 * it. Otherwise they would save over a network they never knew was there.
 */
export const networkCondition = (gymId: number, { viewerId, canEdit }: Viewer) =>
  and(
    eq(gymGuestWifi.gymId, gymId),
    isRunByItsStaff(),
    canEdit ? undefined : notBlockedCondition(gymGuestWifi.savedBy, viewerId),
  );

export async function readNetwork(
  gymId: number,
  viewer: Viewer,
  executor: Executor = db,
): Promise<GymGuestWifi | null> {
  const [found] = await executor
    .select({
      gymUuid: gyms.uuid,
      ssid: gymGuestWifi.ssid,
      passwordAccess: gymGuestWifi.passwordAccess,
      savedAt: gymGuestWifi.savedAt,
    })
    .from(gymGuestWifi)
    .innerJoin(gyms, eq(gyms.id, gymGuestWifi.gymId))
    .where(networkCondition(gymId, viewer));
  return found
    ? {
        gymUuid: found.gymUuid,
        ssid: found.ssid,
        passwordAccess: PASSWORD_ACCESS[found.passwordAccess],
        updatedAt: found.savedAt.toISOString(),
        viewerCanRemove: viewer.canEdit,
      }
    : null;
}

const viewerOf = (ctx: ConnectionContext) => (ctx.isAuthenticated && ctx.userId ? ctx.userId : null);

export const gymGuestWifiQuery = async (
  _: unknown,
  { gymUuid }: { gymUuid: string },
  ctx: ConnectionContext,
): Promise<GymGuestWifi | null> => {
  await applyRateLimit(ctx, 60, 'gym-guest-wifi');
  validateInput(UUIDSchema, gymUuid, 'gymUuid');
  const viewerId = viewerOf(ctx);
  if (!viewerId || !gymGuestWifiEnabledNow()) {
    return null;
  }
  const gym = await resolveCanonicalGymByUuid(gymUuid);
  if (!gym || !(await viewerCanSeeGym(gym, viewerId))) {
    return null;
  }
  return readNetwork(gym.id, { viewerId, canEdit: await userCanEditGym(gym, viewerId) });
};

/** `enrichGym` has worked out the last two for the viewer already. `myRole` is `admin` for the owner. */
type GymParent = { uuid: string; listingState?: GymListingState; myRole?: string | null };

export const gymGuestWifiFieldResolvers = {
  viewerCanShareGuestWifi: async (
    { uuid, listingState, myRole }: GymParent,
    _args: unknown,
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    const viewerId = viewerOf(ctx);
    const isKnownOutsider =
      listingState !== undefined &&
      myRole !== undefined &&
      !(listingState === 'RUN_BY_GYM' && (myRole === 'admin' || myRole === 'editor'));
    if (!viewerId || isKnownOutsider || !gymGuestWifiEnabledNow()) {
      return false;
    }
    const gym = await resolveCanonicalGymByUuid(uuid);
    if (!gym) {
      return false;
    }
    const { isRunByStaff, isStaff } = await readStanding(gym.id, viewerId);
    return isRunByStaff && isStaff && (await gymClaimProbationEndsAt(gym.id)) === null;
  },
};
