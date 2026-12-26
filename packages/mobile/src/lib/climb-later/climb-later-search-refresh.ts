import type { QueryClient } from '@tanstack/react-query';
import { isCatalogueQuery } from '../graphql/author-query-invalidation';

/**
 * Reads the climb searches that show only Climb later again, rows and count: the
 * Collection filter on Climbs. Every other search holds the same climbs after a
 * save as before it, so those are left alone.
 */
export function refreshClimbLaterSearches(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    predicate: (query) => {
      const input = query.queryKey[1];
      return (
        isCatalogueQuery(query) &&
        typeof input === 'object' &&
        input !== null &&
        'onlyFavorited' in input &&
        input.onlyFavorited === true
      );
    },
  });
}
