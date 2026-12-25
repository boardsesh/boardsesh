import type { QueryClient } from '@tanstack/react-query';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../graphql/query-keys';

/**
 * Asks again for the links on climbs and for recent beta where they are on screen, and marks the others as old.
 * A profile's links and those on a session are not in here: the first are no query (`onLinkReported`), the second
 * come with the session.
 */
export function refreshBetaLinks(client: Pick<QueryClient, 'invalidateQueries'>): void {
  void client.invalidateQueries({ queryKey: ['betaLinks'] });
  void client.invalidateQueries({ queryKey: [RECENT_BETA_LINKS_QUERY_KEY] });
}

const listeners = new Set<(link: string) => void>();

/** For a list of links that is no query. Returns how to stop. */
export function onLinkReported(listener: (link: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Their report arrived, so the server leaves the link out of everything they ask for from now on. */
export function refreshAfterLinkReport(client: Pick<QueryClient, 'invalidateQueries'>, link: string): void {
  refreshBetaLinks(client);
  for (const listener of listeners) {
    listener(link);
  }
}
