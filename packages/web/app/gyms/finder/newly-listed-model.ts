import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import {
  catalogueRank,
  hasPlaceableAddress,
  localityFromAddress,
  type FinderBoard,
  type FinderGym,
} from '@boardsesh/gym-finder';
import { gymLogoPath } from '@boardsesh/gym-finder/gym-images';

/**
 * The server-rendered "Newly listed gyms" rows come from the directory query,
 * not the map snapshot. As a `FinderGym` they go through the same shared row
 * model as the panel's list (verdict §3), so both lists draw one row format.
 * The query knows each board's type but not where its setup came from, so
 * every board reads "Kilter · setup not confirmed": nothing the row cannot
 * stand behind.
 */

type DirectoryRowSource = Pick<
  GymDirectoryCard,
  'slug' | 'name' | 'address' | 'latitude' | 'longitude' | 'listingState' | 'boardSummaries' | 'logoUrl' | 'boardCount'
>;

/**
 * The snapshot encoder's home-wall rule on directory fields: a climber listed
 * it, no address places it (the shared `hasPlaceableAddress`), and it has one
 * listed board. `boardSummaries` cannot stand in for the count: it holds one
 * entry per board type and angle, so two boards at one angle read as one.
 * Without a count (an older backend) an unplaceable climber listing is
 * treated as a home wall: hiding one gym too many beats showing someone's home.
 */
export function isHomeWallListing(gym: Pick<DirectoryRowSource, 'listingState' | 'address' | 'boardCount'>): boolean {
  if (gym.listingState !== 'CLIMBER_LISTED' || hasPlaceableAddress(gym.address)) {
    return false;
  }
  return typeof gym.boardCount === 'number' ? gym.boardCount === 1 : true;
}

/** Distinct board types in catalogue order (Kilter, Tension, MoonBoard, then the rest). */
export function directoryBoardTypes(gym: Pick<DirectoryRowSource, 'boardSummaries'>): string[] {
  return [...new Set(gym.boardSummaries.map((summary) => summary.boardType))].sort(
    (left, right) => catalogueRank(left) - catalogueRank(right),
  );
}

/** A board whose setup nobody confirmed: no layout, size or angle. */
function unconfirmedBoard(boardType: string): FinderBoard {
  return { boardType, src: null, confirmed: false, layoutId: null, sizeId: null, angleState: null, fixedAngle: null };
}

/** A directory card as the shared model's `FinderGym`, for `deriveGymRowModel`. */
export function directoryFinderGym(gym: DirectoryRowSource): FinderGym {
  const boardTypes = directoryBoardTypes(gym);
  return {
    slug: gym.slug ?? '',
    name: gym.name,
    lat: gym.latitude ?? 0,
    lng: gym.longitude ?? 0,
    countryCode: null,
    locality: localityFromAddress(gym.address),
    runByGym: gym.listingState === 'RUN_BY_GYM',
    homeWall: isHomeWallListing(gym),
    approximate: false,
    hasWebsite: false,
    logoPath: gymLogoPath(gym.logoUrl ?? null),
    boards: boardTypes.map(unconfirmedBoard),
    boardTypes,
    origin: 'snapshot',
  };
}
