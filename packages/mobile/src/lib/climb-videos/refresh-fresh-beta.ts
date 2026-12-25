import type { QueryClient } from '@tanstack/react-query';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../graphql/query-keys';
import { VIDEO_FEED_KEY } from './video-lists';

/** For pull to refresh on Home: the videos posted here, and the ones on Instagram and TikTok. */
export async function refreshFreshBeta(client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> {
  await Promise.allSettled([
    client.invalidateQueries({ queryKey: [VIDEO_FEED_KEY] }),
    client.invalidateQueries({ queryKey: [RECENT_BETA_LINKS_QUERY_KEY] }),
  ]);
}
