import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { CREW_VIDEO_RINGS_KEY } from '../climb-videos/video-lists';
import { NOTIFICATION_ACTORS_QUERY_KEY } from '../graphql/notification-actors-key';
import { GROUPED_NOTIFICATIONS_QUERY_KEY } from '../graphql/notification-read-cache';
import { CLIMB_LOGS_QUERY_KEY, FOLLOWING_CLIMB_LOGS_QUERY_KEY, LIVE_SESSIONS_QUERY_KEY } from '../graphql/query-keys';

/**
 * Lists where a row is what somebody wrote, logged or did. Climbs, boards and gyms are not here: a block
 * leaves those open, so they wait for the server, which only takes the name off.
 */
const LISTS_OF_PEOPLE: readonly QueryKey[] = [
  ['comments'],
  [CLIMB_LOGS_QUERY_KEY],
  [FOLLOWING_CLIMB_LOGS_QUERY_KEY],
  ['activityFeed'],
  ['crewFeed'],
  ['sessionGroupedFeed'],
  LIVE_SESSIONS_QUERY_KEY,
  [CREW_VIDEO_RINGS_KEY],
  GROUPED_NOTIFICATIONS_QUERY_KEY,
  [NOTIFICATION_ACTORS_QUERY_KEY],
  ['followers'],
  ['following'],
  ['searchUsers'],
  ['privacyFollowRequests'],
  ['playlistSearch'],
];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const mentions = (value: unknown, id: string): boolean =>
  value === id || (isRecord(value) && Object.values(value).some((each) => mentions(each, id)));

/** Works on a list, on an answer with lists in it, and on pages of either. */
function withoutRowsOf(answer: unknown, id: string): unknown {
  if (Array.isArray(answer)) {
    return answer.filter((row) => !mentions(row, id));
  }
  if (!isRecord(answer)) {
    return answer;
  }
  return Object.fromEntries(
    Object.entries(answer).map(([name, value]) => [
      name,
      name === 'pages' && Array.isArray(value)
        ? value.map((page) => withoutRowsOf(page, id))
        : withoutRowsOf(value, id),
    ]),
  );
}

/**
 * Takes a blocked climber out of the lists this phone already has. Asking again is not enough: without
 * signal the old answer stays, and what they wrote with it. A row others are in as well goes too, until
 * the server says what is left of it.
 */
export function dropTheirRows(client: Pick<QueryClient, 'setQueriesData'>, id: string): void {
  for (const queryKey of LISTS_OF_PEOPLE) {
    client.setQueriesData<unknown>({ queryKey }, (answer: unknown) => withoutRowsOf(answer, id));
  }
}
