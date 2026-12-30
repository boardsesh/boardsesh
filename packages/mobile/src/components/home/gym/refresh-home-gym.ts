import type { QueryClient } from '@tanstack/react-query';
import { BOARD_UPCOMING_COMP_QUERY_KEY } from '../../../lib/comps/use-board-upcoming-comp';
import {
  GYM_NOTICE_QUERY_KEY,
  GYM_PICKS_QUERY_KEY,
  GYM_TODAY_QUERY_KEY,
  isGymPicksForHome,
} from '../../../lib/graphql/query-keys';

/** Every part of "At {gym}" asks again. */
export async function refreshHomeGym(client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> {
  await Promise.allSettled([
    // Whether the gym is one to show at all.
    client.invalidateQueries({ queryKey: ['gym'] }),
    client.invalidateQueries({ queryKey: GYM_NOTICE_QUERY_KEY }),
    client.invalidateQueries({ queryKey: GYM_TODAY_QUERY_KEY }),
    // The picks that Climbs has are another read.
    client.invalidateQueries({ queryKey: GYM_PICKS_QUERY_KEY, predicate: isGymPicksForHome }),
    client.invalidateQueries({ queryKey: BOARD_UPCOMING_COMP_QUERY_KEY }),
  ]);
}
