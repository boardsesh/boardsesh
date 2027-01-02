import { SMART_PLAYLIST_COUNTS_QUERY_KEY } from '@boardsesh/playlists-react';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { refreshHomeGym } from '../../components/home/gym/refresh-home-gym';
import { ringsWerePulled } from '../../components/home/use-rings-room';
import { usePullRefresh } from '../../hooks/use-pull-refresh';
import { refreshFreshBeta } from '../../lib/climb-videos/refresh-fresh-beta';
import { refreshCrewRings, refreshVideoCounts } from '../../lib/climb-videos/video-lists';
import {
  FOLLOWED_LIVE_SESSIONS_QUERY_KEY,
  NEW_BENCHMARKS_FOR_ME_QUERY_KEY,
  SESSION_SUMMARY_QUERY_KEY,
  WEEK_ON_BOARD_QUERY_KEY,
} from '../../lib/graphql/query-keys';
import type { HomeSectionLayout } from './use-home-layout';

type Refetchable = { refetch: () => unknown };

type HomeRefreshOptions = {
  sectionLayout: HomeSectionLayout;
  feedVisible: boolean;
  isAuthenticated: boolean;
  feed: Refetchable;
  sessionVoteSummaries: Refetchable;
  tickVoteSummaries: Refetchable;
};

/** Pull to refresh for Home: the sections on screen, then the feed. */
export function useHomeRefresh({
  sectionLayout,
  feedVisible,
  isAuthenticated,
  feed,
  sessionVoteSummaries,
  tickVoteSummaries,
}: HomeRefreshOptions) {
  const queryClient = useQueryClient();
  const ringsVisible = sectionLayout.visible.rings;
  // The Session tile in Jump back in counts the running session's sends.
  const sessionCardVisible = sectionLayout.visible.session || sectionLayout.visible.jumpBackIn;
  const playlistsVisible = sectionLayout.visible.playlists;
  // The project tile in Jump back in marks new beta too.
  const videoCountsVisible = sectionLayout.visible.projectBeta || sectionLayout.visible.jumpBackIn;
  const betaVisible = sectionLayout.visible.beta;
  const newBenchmarksVisible = sectionLayout.visible.newBenchmarks;
  const boardWeekVisible = sectionLayout.visible.boardWeek;
  const gymVisible = sectionLayout.visible.gym;
  const refresh = useCallback(() => {
    // Only what is on screen. Each section subscribes to its own query, so the
    // screen refreshes it by key.
    const sectionRefetches: Promise<void>[] = [];
    if (ringsVisible) {
      ringsWerePulled();
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: FOLLOWED_LIVE_SESSIONS_QUERY_KEY }));
      sectionRefetches.push(refreshCrewRings(queryClient));
    }
    if (sessionCardVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: [SESSION_SUMMARY_QUERY_KEY] }));
    }
    if (playlistsVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: [SMART_PLAYLIST_COUNTS_QUERY_KEY] }));
    }
    if (videoCountsVisible) {
      sectionRefetches.push(refreshVideoCounts(queryClient));
    }
    if (betaVisible) {
      sectionRefetches.push(refreshFreshBeta(queryClient));
    }
    if (newBenchmarksVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: [NEW_BENCHMARKS_FOR_ME_QUERY_KEY] }));
    }
    if (boardWeekVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: [WEEK_ON_BOARD_QUERY_KEY] }));
    }
    if (gymVisible) {
      sectionRefetches.push(refreshHomeGym(queryClient));
    }
    // Without a connection a query waits for one, and the spinner should not wait with it.
    const isOnline = onlineManager.isOnline();
    if (!feedVisible) {
      return isOnline ? Promise.all(sectionRefetches) : undefined;
    }
    void sessionVoteSummaries.refetch();
    void tickVoteSummaries.refetch();
    if (!isAuthenticated) {
      return undefined;
    }
    const refetch = feed.refetch();
    return isOnline ? refetch : undefined;
  }, [
    queryClient,
    ringsVisible,
    sessionCardVisible,
    playlistsVisible,
    videoCountsVisible,
    betaVisible,
    newBenchmarksVisible,
    boardWeekVisible,
    gymVisible,
    feedVisible,
    feed,
    isAuthenticated,
    sessionVoteSummaries,
    tickVoteSummaries,
  ]);

  // The feed asks again on its own too, for new links to its videos. Only a pull shows the spinner: while the
  // feed shows until that is in, and else until the sections are.
  return usePullRefresh(refresh);
}
