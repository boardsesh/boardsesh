import { gql } from 'graphql-request';
import type { Gym, GymBoardSummary, SearchGymsInput } from '@boardsesh/shared-schema';

/**
 * The app gym finder's list and pins. A strict subset of the backend's
 * `DIRECTORY_FIELDS` (`packages/backend/src/graphql/resolvers/social/gym-directory.ts`),
 * so `searchGyms` answers it with the cheap directory projection: two batched
 * reads per page instead of the full `enrichGym` per gym that SEARCH_GYMS's
 * `GYM_FIELDS` costs (about 400 queries for 50 gyms). Until the backend stops
 * enriching signed-in directory selections (slice 0a of #8961) a signed-in
 * request still works, just at the old cost.
 *
 * Its own document rather than SEARCH_GYMS_DIRECTORY so the app and the web
 * card can each change what they draw. Add a field only when the finder row
 * renders it, and only one `DIRECTORY_FIELDS` already holds: anything else puts
 * every row back on the expensive path. Viewer fields (`canClaim`, `canEdit`)
 * come from `GET_GYM` for the one expanded gym.
 */
export const SEARCH_GYMS_FINDER = gql`
  query SearchGymsFinder($input: SearchGymsInput!) {
    searchGyms(input: $input) {
      gyms {
        uuid
        slug
        name
        address
        latitude
        longitude
        listingState
        boardSummaries {
          boardType
          angle
        }
      }
      totalCount
    }
  }
`;

/** Exactly the fields SEARCH_GYMS_FINDER selects. */
export type GymFinderGym = Pick<
  Gym,
  'uuid' | 'slug' | 'name' | 'address' | 'latitude' | 'longitude' | 'listingState'
> & {
  boardSummaries: GymBoardSummary[];
};

export type SearchGymsFinderQueryVariables = {
  input: SearchGymsInput;
};

export type SearchGymsFinderQueryResponse = {
  searchGyms: {
    gyms: GymFinderGym[];
    totalCount: number;
  };
};
