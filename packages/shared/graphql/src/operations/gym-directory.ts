import { gql } from 'graphql-request';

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
