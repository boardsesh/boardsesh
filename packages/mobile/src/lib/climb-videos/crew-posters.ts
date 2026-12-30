import type { InfiniteData, Query, QueryClient } from '@tanstack/react-query';
import type { CrewFeedResult } from '@boardsesh/shared-schema';
import { CREW_FEED_QUERY_KEY } from '../graphql/query-keys';

// The stills on the crew's session cards. Their links are signed and last an hour at least, while Home stays
// mounted for as long as the app is open. The feed is asked again for new ones: only when it has videos, and never
// twice for a still that just doesn't load.

const MINUTE = 60_000;
const LINKS_LAST_MS = 55 * MINUTE;
/** Links this new that don't load are not old links. */
const STILL_NEW_MS = MINUTE / 2;

type CrewFeedPages = InfiniteData<{ crewFeed: CrewFeedResult }>;

const hasVideos = ({ state }: Query) =>
  (state.data as CrewFeedPages | undefined)?.pages.some(({ crewFeed }) =>
    crewFeed.items.some((item) => item.__typename === 'CrewSessionItem' && Boolean(item.session.videos?.length)),
  ) === true;

/** The feed on screen, when it is that old and not on its way already. */
const oldFeed = (client: QueryClient, age: number) =>
  client
    .getQueryCache()
    .findAll({ queryKey: [CREW_FEED_QUERY_KEY], type: 'active', fetchStatus: 'idle' })
    .find((query) => Date.now() - query.state.dataUpdatedAt >= age && hasVideos(query));

function askAgain(client: QueryClient, { queryKey }: Query): void {
  void client.refetchQueries({ queryKey, exact: true });
}

/** They are back on Home. */
export function renewOldPosters(client: QueryClient): void {
  const query = oldFeed(client, LINKS_LAST_MS);
  if (query) {
    askAgain(client, query);
  }
}

/** When a still that did not load made us ask. Every card tells about its own, and one answer is for all of them. */
const askedAt = new WeakMap<QueryClient, number>();

/** A still did not load. Asks once, and not again for as long as the new links should last. */
export function renewBrokenPosters(client: QueryClient): void {
  const query = oldFeed(client, STILL_NEW_MS);
  if (!query || Date.now() - (askedAt.get(client) ?? -Infinity) < LINKS_LAST_MS) {
    return;
  }
  askedAt.set(client, Date.now());
  askAgain(client, query);
}
