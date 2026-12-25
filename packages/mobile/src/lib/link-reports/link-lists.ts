import type { QueryClient } from '@tanstack/react-query';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../graphql/query-keys';

/** Asks again for the lists of Instagram and TikTok links that are on screen, and marks the others as old. */
export function refreshBetaLinks(client: Pick<QueryClient, 'invalidateQueries'>): void {
  void client.invalidateQueries({ queryKey: ['betaLinks'] });
  void client.invalidateQueries({ queryKey: [RECENT_BETA_LINKS_QUERY_KEY] });
}
