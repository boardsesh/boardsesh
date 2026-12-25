import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { NO_PAGES, withFeedPage, type StartedFeed } from '../../lib/climb-videos/feed-pages';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { VIDEO_LIST_STALE_MS, videoFeedKey } from '../../lib/climb-videos/video-lists';
import { climbVideoFeed, type VideoFeedBoard } from '../../lib/video-post/climb-video-requests';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';

/** The board Home is on. Without one of the three there is no feed to ask for. */
export type FreshBetaBoard = {
  boardType: string | null | undefined;
  layoutId: number | null | undefined;
  angle: number | null | undefined;
};

/** The start of the feed across climbs, for the player to go on from. */
export type VideoFeed = {
  videos: readonly ShownVideo[];
  feed: StartedFeed;
};

/**
 * The first page of the videos posted here for this board, for Home. Asks nothing for whoever can't watch them.
 * An error, or a server from before the feed, is the same as no feed.
 */
export function useVideoFeed({ boardType, layoutId, angle }: FreshBetaBoard, enabled: boolean) {
  const { canWatch, isAsking } = useClimbVideoAccess();
  const generation = useAuthGeneration();
  const gone = useGoneVideos();
  const board = useMemo<VideoFeedBoard | null>(
    () => (boardType && layoutId != null && angle != null ? { boardName: boardType, layoutId, angle } : null),
    [boardType, layoutId, angle],
  );
  const asks = enabled && canWatch && board !== null;
  const {
    data: page,
    isError,
    isLoading,
    failureCount,
  } = useQuery({
    queryKey: videoFeedKey(generation, board),
    // Never null when it runs: `asks` says so.
    queryFn: () => climbVideoFeed(board as VideoFeedBoard, null),
    enabled: asks,
    staleTime: VIDEO_LIST_STALE_MS,
  });
  const isKnown = () => {
    if (board === null) {
      return true;
    }
    return !isAsking && (!canWatch || page !== undefined || isError);
  };
  const isOpen = canWatch && page?.openForHome === true;
  const feed = useMemo<VideoFeed | null>(() => {
    if (!isOpen || !page || !board) {
      return null;
    }
    const { videos, ...rest } = withFeedPage(NO_PAGES, page, gone);
    return { videos, feed: { ...rest, board } };
  }, [isOpen, page, board, gone]);
  return {
    /** The server says there is enough on this type of board for a place on Home. */
    isOpen,
    /** Whether that is an answer, or an error after the last retry. False while it may still turn out to be open. */
    isKnown: isKnown(),
    /** Null where there is none, and until it is here. */
    feed,
    /** It may still come. The first failure is enough to go on without it: the retries can take a while. */
    isWaiting: enabled && board !== null && (isAsking || (asks && isLoading && failureCount === 0)),
  };
}
