import { useCallback } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { GET_CREW_FEED } from '@boardsesh/graphql/operations';
import type { CrewFeedResult } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { renewOldPosters, retryPosters, type CrewFeedPage } from '../../climb-videos/crew-posters';
import { rowsOfSession } from '../../climb-videos/session-videos';
import { askWithoutWallSize } from '../../video-post/ask-for-videos';
import { listening } from '../../video-post/climb-video-requests';
import { CREW_FEED_QUERY_KEY } from '../query-keys';
import { getDeviceTimezone } from '../../device-timezone';

/**
 * The zone the server draws each setter's day boundary in, so a climb published
 * at 23:00 local reads as today rather than as whatever UTC calls it.
 *
 * Resolved once at module load: Hermes ships a partial Intl, so this is wrapped
 * — a device whose zone can't be read falls back to the server's own UTC
 * default rather than taking the feed down with it.
 *
 * Once, deliberately. A climber who crosses a zone mid-session keeps the zone
 * the app started in until it restarts, which is the trade for not re-reading
 * Intl on every render or wiring a foreground listener. The zone is part of the
 * query key, so the restart re-fetches rather than serving the old grouping.
 */
const TIME_ZONE = getDeviceTimezone();

async function crewFeedPage(cursor: string | null): Promise<CrewFeedPage> {
  // As for every list with videos: what is on screen hears their likes, their comments and the logs they are on.
  const hear = listening();
  const page = await askWithoutWallSize<{ crewFeed: CrewFeedResult }>(GET_CREW_FEED, {
    // groupClimbs opts this build into CrewClimbGroupItem. The server
    // withholds the member otherwise, because a client without a fragment
    // for it crashes rather than ignoring it.
    input: { limit: 20, cursor, timeZone: TIME_ZONE, groupClimbs: true },
  });
  hear(
    page.crewFeed.items.flatMap((item) => (item.__typename === 'CrewSessionItem' ? rowsOfSession(item.session) : [])),
  );
  return cursor === null ? { ...page, receivedAt: Date.now() } : page;
}

export function useCrewFeed(enabled: boolean) {
  const { userId } = useStoredUserId(enabled);
  const client = useQueryClient();
  // Home stays mounted behind the other tabs, and the links to its stills run out meanwhile.
  useFocusEffect(
    useCallback(() => {
      renewOldPosters(client);
      retryPosters();
    }, [client]),
  );
  return useInfiniteQuery({
    // The zone keys the cache: a climber who crosses one must not keep reading
    // yesterday's grouping.
    queryKey: [CREW_FEED_QUERY_KEY, userId, TIME_ZONE],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => crewFeedPage(pageParam),
    getNextPageParam: (lastPage) => (lastPage.crewFeed.hasMore ? (lastPage.crewFeed.cursor ?? undefined) : undefined),
    enabled: enabled && !!userId,
  });
}
