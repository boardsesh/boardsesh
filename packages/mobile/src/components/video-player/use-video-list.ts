import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BetaLink } from '@boardsesh/shared-schema';
import type { StartedFeed } from '../../lib/climb-videos/feed-pages';
import { growList, startList } from '../../lib/climb-videos/grow-list';
import { mergeVideos, videosOf } from '../../lib/climb-videos/merge-videos';
import { rowsOfSessionPage } from '../../lib/climb-videos/session-page-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { useSessionPage } from '../../lib/graphql/hooks/use-session-page';
import { useBetaVideos } from '../climb-videos/use-beta-videos';
import { useHostedOfClimber } from '../climb-videos/use-hosted-of-climber';
import type { VideoList, VideosFrom } from './open-video';

/** What is known about the rest of a list: more is on its way, this is all of it, or it did not load. */
export type RestOfList = 'coming' | 'all' | 'failed';

/** What there is to swipe through, and how it goes on. */
export type LiveList = {
  videos: readonly ShownVideo[];
  rest: RestOfList;
  /** Asks for the next page. Null while there is nothing to ask for, or no use in asking. */
  loadMore: (() => void) | null;
  tryAgain: () => void;
  /** Only in the feed: why this video is in it, in words. */
  whyOf?: (video: ShownVideo) => string | null;
  /** Only in the feed: how far it is by now. */
  feed?: StartedFeed;
};

/** The next page of the list is asked for with this many videos to go. */
const NEAR_THE_END = 2;
const NO_LINKS: readonly BetaLink[] = [];
const noKey = () => '';
const linkOf = (link: BetaLink) => link;

/** One page at a time, for a list of `count` videos: `loadMore` is null until that one is in, and the end is further away by then. */
export function useMoreInTime(count: number, loadMore: LiveList['loadMore'], active: number): void {
  const isNearTheEnd = active >= count - NEAR_THE_END;
  useEffect(() => {
    if (isNearTheEnd) {
      loadMore?.();
    }
  }, [isNearTheEnd, loadMore]);
}

function useGrowingList(opened: ShownVideo, { videos }: VideoList, live: readonly ShownVideo[]) {
  const [known, setKnown] = useState(() => startList(opened, videos));
  const grown = useMemo(() => growList(known, live), [known, live]);
  if (grown !== known) {
    setKnown(grown);
  }
  return grown;
}

/** The videos of a climb, which the server gives all at once, and its links for the last page. */
export function useClimbVideoList(
  opened: ShownVideo,
  list: VideoList,
  { boardName, uuid }: Extract<VideosFrom, { kind: 'climb' }>,
): LiveList & { links: readonly BetaLink[] } {
  const { items, isKnown, isError, isRefetching, refetch } = useBetaVideos(boardName, uuid);
  const live = useMemo(() => videosOf(items), [items]);
  const links = useMemo(() => items.flatMap((item) => (item.kind === 'link' ? item.link : [])), [items]);
  const videos = useGrowingList(opened, list, live);
  const rest = () => {
    if (isKnown) {
      return 'all';
    }
    return isError && !isRefetching ? 'failed' : 'coming';
  };
  return { videos, links: links.length > 0 ? links : NO_LINKS, rest: rest(), loadMore: null, tryAgain: refetch };
}

/** The videos of a climber, a page at a time. Not their links: those stay on the profile. */
export function useClimberVideoList(
  opened: ShownVideo,
  list: VideoList,
  { userId, pageSize, restrictedProfile }: Extract<VideosFrom, { kind: 'climber' }>,
): LiveList {
  const hosted = useHostedOfClimber(userId, pageSize, restrictedProfile);
  const { posts, rows, gone, isKnown, hasMore, isLoadingMore, isError, isRefetching, loadMore, refetch } = hosted;
  const live = useMemo(
    () => videosOf(mergeVideos({ posts, rows, gone, links: NO_LINKS, linkKey: noKey, linkOf })),
    [posts, rows, gone],
  );
  const videos = useGrowingList(opened, list, live);
  const rest = () => {
    if (isError) {
      return isRefetching ? 'coming' : 'failed';
    }
    return isKnown && !hasMore ? 'all' : 'coming';
  };
  const tryAgain = useCallback(() => void refetch(), [refetch]);
  // While the pages they have are asked for again, asking for the next one does nothing.
  const canAsk = hasMore && !isLoadingMore && !isRefetching;
  return { videos, rest: rest(), loadMore: canAsk ? loadMore : null, tryAgain };
}

/** The videos of a session, which the server gives all at once. Its links stay on the page. */
export function useSessionVideoList(
  opened: ShownVideo,
  list: VideoList,
  { sessionId }: Extract<VideosFrom, { kind: 'session' }>,
): LiveList {
  const { data: session, isError, isRefetching, refetch } = useSessionPage(sessionId);
  const gone = useGoneVideos();
  const rows = rowsOfSessionPage(session);
  const live = useMemo(
    () => videosOf(mergeVideos({ posts: [], rows, gone, links: NO_LINKS, linkKey: noKey, linkOf })),
    [rows, gone],
  );
  const videos = useGrowingList(opened, list, live);
  const rest = () => {
    // A page that came from another screen has no videos yet.
    if (session === null || session?.videos) {
      return 'all';
    }
    return isError && !isRefetching ? 'failed' : 'coming';
  };
  const tryAgain = useCallback(() => void refetch(), [refetch]);
  return { videos, rest: rest(), loadMore: null, tryAgain };
}
