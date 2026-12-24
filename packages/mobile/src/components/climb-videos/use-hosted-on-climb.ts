import { useQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { climbVideosKey, VIDEO_LIST_STALE_MS } from '../../lib/climb-videos/video-lists';
import { climbVideos, type ClimbVideo } from '../../lib/video-post/climb-video-requests';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';

/** How often to look again while another phone is still sending one of theirs. This phone's queue asks for itself. */
const LOOK_AGAIN_MS = 30_000;
export const NO_ROWS: readonly ClimbVideo[] = [];

const isOnItsWay = ({ isMine, state }: ClimbVideo) => isMine && (state === 'UPLOADING' || state === 'PROCESSING');

/** The server's list of videos posted here on one climb. Asks nothing for whoever can't watch them. */
export function useHostedOnClimb(boardName: string, climbUuid: string, enabled: boolean) {
  const { canWatch, isAsking } = useClimbVideoAccess();
  const generation = useAuthGeneration();
  const { data, isLoading, isError, isRefetching, failureCount, refetch } = useQuery({
    queryKey: climbVideosKey(generation, boardName, climbUuid),
    queryFn: () => climbVideos(boardName, climbUuid),
    enabled: enabled && canWatch,
    staleTime: VIDEO_LIST_STALE_MS,
    refetchInterval: ({ state }) => (state.data?.some(isOnItsWay) ? LOOK_AGAIN_MS : false),
  });
  return {
    rows: (canWatch ? data : undefined) ?? NO_ROWS,
    canWatch,
    /** The first failure is enough to go on without them: the retries can take a while. */
    isWaiting: isAsking || (canWatch && isLoading && failureCount === 0),
    /** The list is in, or there is none to come. */
    isKnown: !isAsking && (!canWatch || data !== undefined),
    isError: canWatch && isError,
    isRefetching: canWatch && isRefetching,
    refetch,
  };
}
