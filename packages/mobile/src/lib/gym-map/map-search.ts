import {
  buildGymNameIndex,
  isHiddenHomeWall,
  matchGymNames,
  type FinderGym,
  type GymNameIndex,
  type LatLng,
} from '@boardsesh/gym-finder';

/**
 * The map search's name index. Home walls stay out (verdict §4.1), as they
 * do from the list and the pins, unless they are your own; "Show home walls"
 * and "Search all listings" (slice 5) are the ways to reach the rest.
 */
export function mapSearchIndex(gyms: readonly FinderGym[]): GymNameIndex<FinderGym> {
  return buildGymNameIndex(gyms.filter((gym) => !isHiddenHomeWall(gym)));
}

/** The best `limit` gym names for `query`, nearest first among equals. */
export function mapSearchMatches(
  query: string,
  index: GymNameIndex<FinderGym>,
  origin: LatLng,
  limit: number,
): readonly FinderGym[] {
  return matchGymNames(query, index, origin)
    .slice(0, limit)
    .map((match) => match.gym);
}
