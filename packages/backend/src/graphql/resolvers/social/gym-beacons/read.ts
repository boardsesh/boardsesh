import { and, asc, eq, sql } from 'drizzle-orm';
import { isCommonIdentity } from '@boardsesh/gym-beacons';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymBeacon } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { listedAtGym, sharedIdentityCondition } from '../../../../lib/gym-beacon-file/query';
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
    .select({
      beacon: gymBeacons,
      boardUuid: userBoards.uuid,
      boardName: userBoards.name,
      isShared: sql<boolean>`${sharedIdentityCondition()}`,
    })
    .from(gymBeacons)
    .leftJoin(userBoards, and(eq(userBoards.id, gymBeacons.boardId), listedAtGym(sql`${gymBeacons.gymId}`)))
    .where(and(eq(gymBeacons.gymId, gymId), beaconId ? eq(gymBeacons.id, beaconId) : undefined))
    .orderBy(asc(gymBeacons.createdAt), asc(gymBeacons.id));
  return found.map(({ beacon, boardUuid, boardName, isShared }) => ({
    uuid: beacon.id,
    kind: beacon.kind === 'eddystone' ? 'EDDYSTONE' : 'NAME',
    identity: beacon.identity,
    deviceName: beacon.deviceName,
    place: beacon.boardId === null ? 'RECEPTION' : 'BOARD',
    board: boardUuid !== null && boardName !== null ? { uuid: boardUuid, name: boardName } : null,
    needsSecondSign: isShared || isCommonIdentity(beacon),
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

export const gymBeaconFieldResolvers = {
  viewerCanManageGymBeacons: async (
    { uuid }: { uuid: string },
    _args: unknown,
    ctx: ConnectionContext,
  ): Promise<boolean> => (await canManage(uuid, ctx)) !== null,
};
