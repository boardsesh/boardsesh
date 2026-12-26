import { useCallback, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { userVideosKey, VIDEO_LIST_STALE_MS } from '../../lib/climb-videos/video-lists';
import { videosOnLogs } from '../../lib/climb-videos/videos-on-logs';
import { userVideos } from '../../lib/video-post/climb-video-requests';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';

export type CountVideos = (tickUuids: readonly string[]) => Promise<ReadonlyMap<string, number>>;

const NONE: ReadonlyMap<string, number> = new Map();

/**
 * How many of their own videos are on each of these logs, for someone who is about to delete them. That can take
 * a moment, so it only asks for a climber who watches videos and has any. The phone finds that out while they
 * look at their logbook, and everybody else gets the answer at once.
 */
export function useVideosOnLogs(isOwner = true): CountVideos {
  const { canWatch } = useClimbVideoAccess();
  const { userId } = useStoredUserId(canWatch && isOwner);
  const generation = useAuthGeneration();
  const { data: hasAny, isFetching } = useQuery({
    // In the family of their other lists, so a video that is posted or goes away counts here too.
    queryKey: [...userVideosKey(generation, userId, 1), 'any'],
    queryFn: async () => (await userVideos(userId ?? '', 1, 0)).length > 0,
    enabled: canWatch && isOwner && Boolean(userId),
    staleTime: VIDEO_LIST_STALE_MS,
  });
  const hasNone = useRef(false);
  hasNone.current = !canWatch || (hasAny === false && !isFetching);
  // The same function all along: the rows of a whole logbook hang on it.
  return useCallback(async (tickUuids) => (hasNone.current ? NONE : videosOnLogs(tickUuids)), []);
}
