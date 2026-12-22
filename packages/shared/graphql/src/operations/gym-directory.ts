import { gql } from 'graphql-request';
import type { Gym, GymBoardSummary, SearchGymsInput } from '@boardsesh/shared-schema';

// Count gyms, including those with several boards of the same type only once.
// Keep limit: 1 for rolling deploys while older backends still load a page.
export const SEARCH_GYMS_DIRECTORY_COUNTS = gql`
  query SearchGymsDirectoryCounts {
    all: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1 }) {
      totalCount
    }
    kilter: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["kilter"] }) {
      totalCount
    }
    moonboard: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["moonboard"] }) {
      totalCount
    }
    tension: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["tension"] }) {
      totalCount
    }
  }
`;

export type SearchGymsDirectoryCountsQueryResponse = Record<
  'all' | 'kilter' | 'moonboard' | 'tension',
  { totalCount: number }
>;

/**
 * The public `/gyms` directory list. A separate document from SEARCH_GYMS on
 * purpose: it selects only what a directory card renders, so the card's cost
 * doesn't ride along on GET_GYM / GET_MY_GYMS / SEARCH_GYMS. `boardSummaries` in
 * particular stays out of the shared GYM_FIELDS — it's a list, and mobile's
 * useNearbyGyms rides that fragment at limit 50 for a picker that never draws
 * board chips.
 *
 * It selects nothing the list doesn't draw, and that is a rule rather than an
 * accident: `hasMore` is unused because paging is driven by `totalCount` and
 * the page size. Add a field here only when something renders it. `logoUrl`
 * and `boardCount` are for the gym finder's "Newly listed gyms" rows: the
 * logo badge, and the home-wall rule (one listed board), which
 * `boardSummaries` cannot answer since it holds one entry per type and angle.
 */
export const SEARCH_GYMS_DIRECTORY = gql`
  query SearchGymsDirectory($input: SearchGymsInput!) {
    searchGyms(input: $input) {
      gyms {
        uuid
        slug
        name
        address
        latitude
        longitude
        isClaimed
        listingState
        logoUrl
        boardCount
        boardSummaries {
          boardType
          angle
        }
      }
      totalCount
    }
  }
`;

export type GymDirectoryCard = Pick<
  Gym,
  'uuid' | 'slug' | 'name' | 'address' | 'latitude' | 'longitude' | 'isClaimed' | 'listingState'
> &
  Partial<Pick<Gym, 'logoUrl' | 'boardCount'>> & {
    boardSummaries: GymBoardSummary[];
  };

export type SearchGymsDirectoryQueryVariables = {
  input: SearchGymsInput;
};

export type SearchGymsDirectoryQueryResponse = {
  searchGyms: {
    gyms: GymDirectoryCard[];
    totalCount: number;
  };
};
