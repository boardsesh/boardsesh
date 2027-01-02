import type { QueryClient } from '@tanstack/react-query';
import { CREW_FEED_QUERY_KEY } from '../graphql/query-keys';
import type { ClimbToCount, ClimbVideoCount, VideoFeedBoard } from '../video-post/climb-video-requests';

const ON_A_CLIMB = 'climbVideos';
const OF_A_CLIMBER = 'userVideos';
export const VIDEO_FEED_KEY = 'climbVideoFeed';
const ON_LOGS = 'logExtras';
export const CREW_VIDEO_RINGS_KEY = 'crewVideoRings';
const COUNTS = 'climbVideoCounts';
const SESSION_DETAIL = 'sessionDetail';
const ON_ITS_PAGE = 'page';

/** `generation` is `useAuthGeneration`'s: who may watch what depends on who is asking. */
export const climbVideosKey = (generation: number, boardName: string, climbUuid: string) =>
  [ON_A_CLIMB, generation, boardName, climbUuid] as const;
export const userVideosKey = (generation: number, userId: string | null | undefined, pageSize: number) =>
  [OF_A_CLIMBER, generation, userId, pageSize] as const;
/** The first page of the feed, for Home. The player asks for the rest itself. */
export const videoFeedKey = (generation: number, board: VideoFeedBoard | null) =>
  [VIDEO_FEED_KEY, generation, board?.boardName, board?.layoutId, board?.angle] as const;

/** The climbers they follow with new videos, for the rings on Home. */
export const crewVideoRingsKey = (generation: number) => [CREW_VIDEO_RINGS_KEY, generation] as const;

/** A session's own page. It starts as `useSessionDetail`'s key does, so a refresh of the session has this one too. */
export const sessionPageKey = (generation: number, sessionId: string | undefined) =>
  [SESSION_DETAIL, sessionId, ON_ITS_PAGE, generation] as const;

/** What is new on a set of climbs, such as the climber's projects. */
export const climbVideoCountsKey = (generation: number, climbs: readonly ClimbToCount[]) =>
  [COUNTS, generation, climbs] as const;

/** Every answer to that on screen now, for one account. */
export const videoCountsOnScreen = (client: QueryClient, generation: number): readonly ClimbVideoCount[] =>
  client
    .getQueriesData<readonly ClimbVideoCount[]>({ queryKey: [COUNTS, generation], type: 'active' })
    .flatMap(([, answers]) => answers ?? []);

/** What hangs on a page of logs, their videos too. */
export const logExtrasKey = (generation: number, tickUuids: readonly string[]) =>
  [ON_LOGS, generation, tickUuids] as const;

/** A list keeps small signed pictures, which run out, so it is never old for long. */
export const VIDEO_LIST_STALE_MS = 5 * 60_000;

/** Asks again what is new, where that is on screen. Several can ask for the same news, and one request does. */
export function refreshVideoCounts(client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> {
  return client.invalidateQueries({ queryKey: [COUNTS] }, { cancelRefetch: false });
}

/** Asks again about the logs on screen: they pulled their logbook down, or a video of it changed. */
export function refreshLogExtras(client: Pick<QueryClient, 'invalidateQueries'>): void {
  void client.invalidateQueries({ queryKey: [ON_LOGS] });
}

/** Asks again who has something new to watch. Settles when the answer is in, if the rings are on screen. */
export const refreshCrewRings = (client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> =>
  client.invalidateQueries({ queryKey: [CREW_VIDEO_RINGS_KEY] });

/** Asks again for the lists of hosted videos that are on screen, and marks the others as old. Not for the logs. */
export function refreshHostedLists(client: Pick<QueryClient, 'invalidateQueries'>): void {
  void client.invalidateQueries({ queryKey: [ON_A_CLIMB] });
  void client.invalidateQueries({ queryKey: [OF_A_CLIMBER] });
  void client.invalidateQueries({ queryKey: [VIDEO_FEED_KEY] });
  void refreshVideoCounts(client);
}

/**
 * The same with the logs and sessions that are on screen and the session cards on Home, for when a video came, went
 * or moved.
 * Home asks for every page of its feed again, so not for a like or a link.
 */
export function refreshVideoLists(client: Pick<QueryClient, 'invalidateQueries'>): void {
  refreshHostedLists(client);
  void client.invalidateQueries({ queryKey: [CREW_FEED_QUERY_KEY] });
  // Only the pages: the other answers about a session have no videos.
  void client.invalidateQueries({
    queryKey: [SESSION_DETAIL],
    predicate: ({ queryKey }) => queryKey[2] === ON_ITS_PAGE,
  });
  refreshLogExtras(client);
}
