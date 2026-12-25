import type { QueryClient } from '@tanstack/react-query';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../graphql/query-keys';

/**
 * Asks again for the links on climbs and for recent beta where they are on screen, and marks the others as old.
 * A profile's links and those on a session are not in here: the first are no query, the second come with the session.
 */
export function refreshBetaLinks(client: Pick<QueryClient, 'invalidateQueries'>): void {
  void client.invalidateQueries({ queryKey: ['betaLinks'] });
  void client.invalidateQueries({ queryKey: [RECENT_BETA_LINKS_QUERY_KEY] });
}
