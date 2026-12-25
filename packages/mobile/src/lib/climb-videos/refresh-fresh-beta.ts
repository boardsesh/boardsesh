import type { QueryClient } from '@tanstack/react-query';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../graphql/query-keys';
import { VIDEO_FEED_KEY } from './video-lists';

let pulls = 0;
const listeners = new Set<() => void>();

/** Counts the pulls. After one, the shelf may put its cards in another order. */
export const freshBetaPulls = {
  get: () => pulls,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** For pull to refresh on Home: the videos posted here, and the ones on Instagram and TikTok. */
export async function refreshFreshBeta(client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> {
  pulls += 1;
  listeners.forEach((listener) => listener());
  await Promise.allSettled([
    client.invalidateQueries({ queryKey: [VIDEO_FEED_KEY] }),
    client.invalidateQueries({ queryKey: [RECENT_BETA_LINKS_QUERY_KEY] }),
  ]);
}
