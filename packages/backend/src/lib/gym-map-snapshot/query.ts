import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { gyms, userBoards } from '@boardsesh/db/schema';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { gymBoardListingConditions, gymLocationFilter } from '../../graphql/resolvers/social/gym-discovery-filters';
import { ownerHoldsClaimOrHandoverColumn } from '../../graphql/resolvers/social/gym-run-by-staff';
import { boardSetupSourceColumns, type BoardSetupSourceFacts } from '../board-setup-source';

/** One gym in the snapshot's scope. Never carries the uuid, owner id, contact details or counts. */
export type GymMapGymRow = {
  id: number;
  slug: string;
  name: string;
  latitude: number;
  longitude: number;
  address: string | null;
  /** The listing is not the system account's: a person or a gym listed it. */
  personListed: boolean;
  /** Listing state RUN_BY_GYM (`gymListingState`). */
  runByGym: boolean;
  hasWebsite: boolean;
};

/** One board an anonymous visitor may see listed at a gym in scope, spray and flag-gated types included. */
export type GymMapBoardRow = BoardSetupSourceFacts & {
  gymId: number;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  isAngleAdjustable: boolean;
};

/**
 * Public, listed, live, unmerged gyms with a slug and a pin. The same population
 * the www directory counts (`requireSlug` + `requireLocation`): merged twins are
 * soft-deleted already, and the merge pointer is checked as well.
 */
function gymScope() {
  return and(
    eq(gyms.isPublic, true),
    eq(gyms.isListed, true),
    isNull(gyms.deletedAt),
    isNull(gyms.mergedIntoGymId),
    isNotNull(gyms.slug),
    ne(gyms.slug, ''),
    gymLocationFilter(true, sql`${gyms.latitude}`, sql`${gyms.longitude}`) ?? undefined,
  );
}

/**
 * Two statements, run together: every gym in scope, and every board an
 * anonymous visitor may see at those gyms (`gymBoardListingConditions()` with
 * no viewer), with its setup-source facts. No per-gym or per-board round trip.
 */
export async function loadGymMapRows(): Promise<{ gyms: GymMapGymRow[]; boards: GymMapBoardRow[] }> {
  const [gymRows, boardRows] = await Promise.all([
    db
      .select({
        id: gyms.id,
        slug: gyms.slug,
        name: gyms.name,
        latitude: gyms.latitude,
        longitude: gyms.longitude,
        address: gyms.address,
        personListed: sql<boolean>`${ne(gyms.ownerId, SYSTEM_BOARD_OWNER_ID)}`,
        runByGym: sql<boolean>`(${ne(gyms.ownerId, SYSTEM_BOARD_OWNER_ID)} AND ${ownerHoldsClaimOrHandoverColumn()})`,
        hasWebsite: sql<boolean>`(coalesce(btrim(${gyms.website}), '') <> '')`,
      })
      .from(gyms)
      .where(gymScope())
      .orderBy(gyms.id),
    db
      .select({
        gymId: userBoards.gymId,
        layoutId: userBoards.layoutId,
        sizeId: userBoards.sizeId,
        setIds: userBoards.setIds,
        angle: userBoards.angle,
        isAngleAdjustable: userBoards.isAngleAdjustable,
        ...boardSetupSourceColumns(),
      })
      .from(userBoards)
      .innerJoin(gyms, eq(gyms.id, userBoards.gymId))
      .where(and(gymScope(), ...gymBoardListingConditions()))
      .orderBy(userBoards.gymId, userBoards.boardType, userBoards.layoutId, userBoards.sizeId, userBoards.id),
  ]);

  return {
    gyms: gymRows.flatMap((gym) =>
      gym.slug !== null && gym.latitude !== null && gym.longitude !== null
        ? [{ ...gym, slug: gym.slug, latitude: gym.latitude, longitude: gym.longitude }]
        : [],
    ),
    boards: boardRows.flatMap((board) => (board.gymId === null ? [] : [{ ...board, gymId: board.gymId }])),
  };
}
