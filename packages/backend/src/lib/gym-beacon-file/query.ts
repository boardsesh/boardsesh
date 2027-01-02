import { and, asc, eq, exists, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import type { BeaconIdentity } from '@boardsesh/gym-beacons';
import { gymBeacons, gyms, userBoards } from '@boardsesh/db/schema';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { gymBoardListingConditions } from '../../graphql/resolvers/social/gym-discovery-filters';
import { ownerHoldsClaimOrHandoverColumn } from '../../graphql/resolvers/social/gym-run-by-staff';

/** One device the public file names. */
export type GymBeaconFileRow = BeaconIdentity & {
  gymId: number;
  /** Null for a device that only says which gym it is. */
  boardUuid: string | null;
  /** Another gym registered the same device, so on its own it says nothing. */
  isShared: boolean;
};

export type GymBeaconFileGymRow = {
  id: number;
  uuid: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
};

export type GymBeaconFileRows = {
  beacons: GymBeaconFileRow[];
  gyms: GymBeaconFileGymRow[];
  /** Every board a signed-out climber sees at those gyms. */
  boards: { gymId: number; uuid: string }[];
};

const otherBeacons = alias(gymBeacons, 'other_gym_beacons');
const otherGyms = alias(gyms, 'other_gyms');

/** For a query over `gym_beacons`: another live gym registered a device that broadcasts the same. */
export function sharedIdentityCondition(): SQL {
  return exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(otherBeacons)
      .innerJoin(otherGyms, eq(otherGyms.id, otherBeacons.gymId))
      .where(
        and(
          eq(otherBeacons.kind, gymBeacons.kind),
          eq(otherBeacons.identity, gymBeacons.identity),
          ne(otherBeacons.gymId, gymBeacons.gymId),
          isNull(otherGyms.deletedAt),
          isNull(otherGyms.mergedIntoGymId),
        ),
      ),
  );
}

/**
 * For a query over `user_boards`: a board climbers can see at this gym, as a
 * signed-out one would. Whoever runs the gym learns nothing new about a private
 * or unlisted board linked to it.
 */
export const listedAtGym = (gymId: number | SQL): SQL | undefined =>
  and(sql`${userBoards.gymId} = ${gymId}`, ...gymBoardListingConditions());

/** Gyms anybody can find, still run by their own staff. */
const gymScope = () =>
  and(
    eq(gyms.isPublic, true),
    eq(gyms.isListed, true),
    isNull(gyms.deletedAt),
    isNull(gyms.mergedIntoGymId),
    ne(gyms.ownerId, SYSTEM_BOARD_OWNER_ID),
    ownerHoldsClaimOrHandoverColumn(),
  );

/** Every device that counts today. One whose board left the gym is skipped until staff move it. */
export async function loadGymBeaconFileRows(): Promise<GymBeaconFileRows> {
  const found = await db
    .select({
      gymId: gymBeacons.gymId,
      boardId: gymBeacons.boardId,
      boardUuid: userBoards.uuid,
      kind: gymBeacons.kind,
      identity: gymBeacons.identity,
      isShared: sql<boolean>`${sharedIdentityCondition()}`,
    })
    .from(gymBeacons)
    .innerJoin(gyms, eq(gyms.id, gymBeacons.gymId))
    .leftJoin(userBoards, and(eq(userBoards.id, gymBeacons.boardId), listedAtGym(sql`${gymBeacons.gymId}`)))
    .where(gymScope())
    .orderBy(asc(gymBeacons.gymId), asc(gymBeacons.createdAt), asc(gymBeacons.id));
  const beacons = found.flatMap(({ boardId, ...beacon }) =>
    boardId !== null && beacon.boardUuid === null ? [] : [beacon],
  );
  const gymIds = [...new Set(beacons.map((beacon) => beacon.gymId))];
  if (gymIds.length === 0) {
    return { beacons, gyms: [], boards: [] };
  }

  const [gymRows, boardRows] = await Promise.all([
    db
      .select({
        id: gyms.id,
        uuid: gyms.uuid,
        name: gyms.name,
        latitude: gyms.latitude,
        longitude: gyms.longitude,
      })
      .from(gyms)
      .where(inArray(gyms.id, gymIds))
      .orderBy(asc(gyms.id)),
    db
      .select({ gymId: userBoards.gymId, uuid: userBoards.uuid })
      .from(userBoards)
      .where(and(inArray(userBoards.gymId, gymIds), ...gymBoardListingConditions()))
      .orderBy(asc(userBoards.id)),
  ]);
  return {
    beacons,
    gyms: gymRows,
    boards: boardRows.flatMap(({ gymId, uuid }) => (gymId === null ? [] : [{ gymId, uuid }])),
  };
}
