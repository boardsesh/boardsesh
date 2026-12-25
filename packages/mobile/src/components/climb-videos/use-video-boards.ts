import { useQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { climbVideoBoards } from '../../lib/video-post/climb-video-requests';

const STALE_AFTER_MS = 60_000;

/** What the server says this climber can name on a video of this climb. */
export function useVideoBoards(
  { boardName, uuid }: { boardName: string; uuid: string },
  alsoBoardUuids: readonly string[],
  enabled = true,
) {
  const generation = useAuthGeneration();
  const { data, isError, fetchStatus, refetch } = useQuery({
    queryKey: ['climbVideoBoards', generation, boardName, uuid, ...alsoBoardUuids],
    queryFn: () => climbVideoBoards(boardName, uuid, alsoBoardUuids),
    enabled,
    staleTime: STALE_AFTER_MS,
  });
  return {
    /** Null until it has answered. */
    choices: data ?? null,
    /** No signal counts: then the question waits, and says nothing. */
    hasFailed: !data && fetchStatus !== 'fetching' && (isError || fetchStatus === 'paused'),
    askAgain: refetch,
  };
}
