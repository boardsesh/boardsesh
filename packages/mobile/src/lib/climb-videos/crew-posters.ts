import { focusManager, onlineManager, type InfiniteData, type Query, type QueryClient } from '@tanstack/react-query';
import type { CrewFeedResult } from '@boardsesh/shared-schema';
import { CREW_FEED_QUERY_KEY } from '../graphql/query-keys';

// The stills on the crew's session cards. Home stays mounted for as long as the app is open, and their links end: on
// a whole hour, one to two hours after they were signed. Until the next hour the server gives the same link again, so
// a younger still that did not load gets another try at its own link, and the feed is left alone.

const MINUTE = 60_000;
/** From here on every link is another one than the feed has. */
const LINKS_LAST_MS = 60 * MINUTE;
/** After a request that failed. Each card that comes on screen asks for its own stills. */
const PAUSE_MS = MINUTE;

/** Links that came at `receivedAt` can have run out, and the last request did not fail just now. */
export function canRenewLinks(receivedAt: number, failedAt: number): boolean {
  const now = Date.now();
  return now - receivedAt >= LINKS_LAST_MS && now - failedAt >= PAUSE_MS;
}

/** The first page says when it came. The pages under it are younger, and paging leaves its time alone. */
export type CrewFeedPage = { crewFeed: CrewFeedResult; receivedAt?: number };

const pagesOf = ({ state }: Query) => (state.data as InfiniteData<CrewFeedPage> | undefined)?.pages ?? [];
const receivedAt = (query: Query) => pagesOf(query)[0]?.receivedAt ?? 0;
const hasVideos = (query: Query) =>
  pagesOf(query).some(({ crewFeed }) =>
    crewFeed.items.some((item) => item.__typename === 'CrewSessionItem' && Boolean(item.session.videos?.length)),
  );

/**
 * Asks for the feed again when the links on it can have run out: as they come back to Home, and when a still does not
 * load. One answer is for every still. Not for a feed without videos, and not while it is on its way already.
 */
export function renewOldPosters(client: QueryClient): void {
  const old = client
    .getQueryCache()
    .findAll({ queryKey: [CREW_FEED_QUERY_KEY], type: 'active', fetchStatus: 'idle' })
    .find((query) => canRenewLinks(receivedAt(query), query.state.errorUpdatedAt) && hasVideos(query));
  if (old) {
    void client.refetchQueries({ queryKey: old.queryKey, exact: true });
  }
}

const waiting = new Set<() => void>();

/** They are back on Home: the stills that did not load get another try. */
export function retryPosters(): void {
  for (const tryAgain of waiting) {
    tryAgain();
  }
}

/** For a still that did not load. Also hears it when the connection or the app is back. */
export function onPosterRetry(tryAgain: () => void): () => void {
  const onceBack = (isBack: boolean) => {
    if (isBack) {
      tryAgain();
    }
  };
  waiting.add(tryAgain);
  const stops = [onlineManager.subscribe(onceBack), focusManager.subscribe(onceBack)];
  return () => {
    waiting.delete(tryAgain);
    stops.forEach((stop) => stop());
  };
}
