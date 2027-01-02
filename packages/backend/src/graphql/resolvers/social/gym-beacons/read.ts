import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { isCommonIdentity } from '@boardsesh/gym-beacons';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymBeacon, GymListingState } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { listedAtGym, readCountingBeacons } from '../../../../lib/gym-beacon-file/query';
import { canUseGymBeacons } from '../../../../services/gym-beacons-flag';
import { UUIDSchema } from '../../../../validation/schemas';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { readStanding } from '../gym-notices/read';
import { resolveCanonicalGymByUuid, userCanEditGym } from '../gyms';

const { gymBeacons, userBoards } = dbSchema;

type Executor = typeof db | DbTransaction;

/** This gym's devices, oldest first, or the one asked for. */
export async function readGymBeacons(gymId: number, executor: Executor = db, beaconId?: string): Promise<GymBeacon[]> {
  const found = await executor
    .select({ beacon: gymBeacons, boardUuid: userBoards.uuid, boardName: userBoards.name })
    .from(gymBeacons)
    .leftJoin(userBoards, and(eq(userBoards.id, gymBeacons.boardId), listedAtGym(sql`${gymBeacons.gymId}`)))
    .where(and(eq(gymBeacons.gymId, gymId), beaconId ? eq(gymBeacons.id, beaconId) : undefined))
    .orderBy(asc(gymBeacons.createdAt), asc(gymBeacons.id));
  if (found.length === 0) {
    return [];
  }
  const identities = found.map(({ beacon }) => beacon.identity);
  const elsewhere = await readCountingBeacons(
    and(ne(gymBeacons.gymId, gymId), inArray(gymBeacons.identity, identities)),
    executor,
  );
  const sharedWithAnotherGym = new Set(elsewhere.map(({ kind, identity }) => `${kind}:${identity}`));
  return found.map(({ beacon, boardUuid, boardName }) => ({
    uuid: beacon.id,
    kind: beacon.kind === 'eddystone' ? 'EDDYSTONE' : 'NAME',
    identity: beacon.identity,
    deviceName: beacon.deviceName,
    place: beacon.boardId === null ? 'RECEPTION' : 'BOARD',
    board: boardUuid !== null && boardName !== null ? { uuid: boardUuid, name: boardName } : null,
    needsSecondSign: isCommonIdentity(beacon) || sharedWithAnotherGym.has(`${beacon.kind}:${beacon.identity}`),
    createdAt: beacon.createdAt.toISOString(),
  }));
}

/** Whoever can edit a gym that its own staff run, and is in the flag. */
async function canManage(gymUuid: string, ctx: ConnectionContext): Promise<{ gymId: number } | null> {
  const viewerId = ctx.isAuthenticated ? ctx.userId : undefined;
  if (!viewerId) {
    return null;
  }
  const gym = await resolveCanonicalGymByUuid(gymUuid);
  if (!gym || !(await userCanEditGym(gym, viewerId))) {
    return null;
  }
  const { isRunByStaff } = await readStanding(gym.id, viewerId);
  // Last: it can wait for PostHog, and few viewers get this far.
  return isRunByStaff && (await canUseGymBeacons(viewerId)) ? { gymId: gym.id } : null;
}

export const gymBeaconsQuery = async (
  _: unknown,
  args: { gymUuid: string },
  ctx: ConnectionContext,
): Promise<GymBeacon[]> => {
  await applyRateLimit(ctx, 60, 'gym-beacons');
  const managed = await canManage(validateInput(UUIDSchema, args.gymUuid, 'gymUuid'), ctx);
  return managed ? readGymBeacons(managed.gymId) : [];
};

/** `enrichGym` has worked out `listingState` already, which spares a list of gyms the queries. */
type GymParent = { uuid: string; listingState?: GymListingState };

export const gymBeaconFieldResolvers = {
  viewerCanManageGymBeacons: async (
    { uuid, listingState }: GymParent,
    _args: unknown,
    ctx: ConnectionContext,
  ): Promise<boolean> =>
    (listingState === undefined || listingState === 'RUN_BY_GYM') && (await canManage(uuid, ctx)) !== null,
};
