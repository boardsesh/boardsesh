import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import type { BeaconIdentity } from '@boardsesh/gym-beacons';
import { gymBeacons, gymMembers, gyms, userBoards } from '@boardsesh/db/schema';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../db/after-commit';
import { db } from '../../db/client';
import { gymBoardListingConditions } from '../../graphql/resolvers/social/gym-discovery-filters';
import { ownerHoldsClaimOrHandoverColumn } from '../../graphql/resolvers/social/gym-run-by-staff';

/** One device the public file names. */
export type GymBeaconFileRow = BeaconIdentity & {
  gymId: number;
  /** Null for a device that only says which gym it is. */
  boardUuid: string | null;
};

export type GymBeaconFileGymRow = {
  id: number;
  uuid: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
};

/** A live board at a gym, also one that climbers can't see. */
export type GymBeaconFileBoardRow = { gymId: number; uuid: string; isListed: boolean; isGymsOwn: boolean };

export type GymBeaconFileRows = {
  beacons: GymBeaconFileRow[];
  gyms: GymBeaconFileGymRow[];
  boards: GymBeaconFileBoardRow[];
};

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

/**
 * The devices that count today, all or those that match. One whose board left the
 * gym is skipped until staff move it. Nothing else makes another gym's device
 * common either, so nobody can do that from a gym climbers can't find.
 */
export function readCountingBeacons(
  where?: SQL,
  executor: typeof db | DbTransaction = db,
): Promise<GymBeaconFileRow[]> {
  return executor
    .select({
      gymId: gymBeacons.gymId,
      boardUuid: userBoards.uuid,
      kind: gymBeacons.kind,
      identity: gymBeacons.identity,
    })
    .from(gymBeacons)
    .innerJoin(gyms, eq(gyms.id, gymBeacons.gymId))
    .leftJoin(userBoards, and(eq(userBoards.id, gymBeacons.boardId), listedAtGym(sql`${gymBeacons.gymId}`)))
    .where(and(gymScope(), or(isNull(gymBeacons.boardId), isNotNull(userBoards.id)), where))
    .orderBy(asc(gymBeacons.gymId), asc(gymBeacons.createdAt), asc(gymBeacons.id));
}

/** The board's owner also runs the gym, or it came from a sync. Any climber can list their own board at a gym. */
const isGymsOwnBoard = () =>
  or(
    eq(userBoards.ownerId, SYSTEM_BOARD_OWNER_ID),
    eq(userBoards.ownerId, gyms.ownerId),
    inArray(
      userBoards.ownerId,
      new QueryBuilder()
        .select({ userId: gymMembers.userId })
        .from(gymMembers)
        .where(and(eq(gymMembers.gymId, gyms.id), inArray(gymMembers.role, ['admin', 'editor']))),
    ),
  );

/** Everything the public file is made of. */
export async function loadGymBeaconFileRows(): Promise<GymBeaconFileRows> {
  const beacons = await readCountingBeacons();
  const gymIds = [...new Set(beacons.map((beacon) => beacon.gymId))];
  if (gymIds.length === 0) {
    return { beacons, gyms: [], boards: [] };
  }

  const [gymRows, boards] = await Promise.all([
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
      .select({
        gymId: gyms.id,
        uuid: userBoards.uuid,
        isListed: sql<boolean>`(${and(...gymBoardListingConditions())}) IS TRUE`,
        isGymsOwn: sql<boolean>`(${isGymsOwnBoard()}) IS TRUE`,
      })
      .from(userBoards)
      .innerJoin(gyms, eq(gyms.id, userBoards.gymId))
      .where(and(inArray(gyms.id, gymIds), isNull(userBoards.deletedAt))),
  ]);
  return { beacons, gyms: gymRows, boards };
}
