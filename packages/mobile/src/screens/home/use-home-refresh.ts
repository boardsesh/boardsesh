import { SMART_PLAYLIST_COUNTS_QUERY_KEY } from '@boardsesh/playlists-react';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { refreshHomeGym } from '../../components/home/gym/refresh-home-gym';
import { refreshFreshBeta } from '../../lib/climb-videos/refresh-fresh-beta';
import { refreshVideoCounts } from '../../lib/climb-videos/video-lists';
import {
  FOLLOWED_LIVE_SESSIONS_QUERY_KEY,
  NEW_BENCHMARKS_FOR_ME_QUERY_KEY,
  SESSION_SUMMARY_QUERY_KEY,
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
  // The board card in Jump back in counts the running session's sends.
  const sessionCardVisible = sectionLayout.visible.session || sectionLayout.visible.jumpBackIn;
  const playlistsVisible = sectionLayout.visible.playlists;
  const projectBetaVisible = sectionLayout.visible.projectBeta;
  const betaVisible = sectionLayout.visible.beta;
  const newBenchmarksVisible = sectionLayout.visible.newBenchmarks;
  const gymVisible = sectionLayout.visible.gym;
  // The spinner follows the feed's refetch while the feed shows, as it always
  // has. Without the feed it follows the sections' own refetches.
  const [sectionsRefreshing, setSectionsRefreshing] = useState(false);
  // Which pull is the latest, so an earlier one settling can't drop the spinner
  // while a later one is still out.
  const latestRefreshRef = useRef(0);
  const handleRefresh = useCallback(() => {
    // Only what is on screen. Each section subscribes to its own query, so the
    // screen refreshes it by key.
    const sectionRefetches: Promise<void>[] = [];
    if (ringsVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: FOLLOWED_LIVE_SESSIONS_QUERY_KEY }));
    }
    if (sessionCardVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: [SESSION_SUMMARY_QUERY_KEY] }));
    }
    if (playlistsVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: [SMART_PLAYLIST_COUNTS_QUERY_KEY] }));
    }
    if (projectBetaVisible) {
      sectionRefetches.push(refreshVideoCounts(queryClient));
    }
    if (betaVisible) {
      sectionRefetches.push(refreshFreshBeta(queryClient));
    }
    if (newBenchmarksVisible) {
      sectionRefetches.push(queryClient.invalidateQueries({ queryKey: [NEW_BENCHMARKS_FOR_ME_QUERY_KEY] }));
    }
    if (gymVisible) {
      sectionRefetches.push(refreshHomeGym(queryClient));
    }
    if (sectionRefetches.length > 0) {
      latestRefreshRef.current += 1;
      const refresh = latestRefreshRef.current;
      setSectionsRefreshing(true);
      void Promise.allSettled(sectionRefetches).then(() => {
        if (latestRefreshRef.current === refresh) {
          setSectionsRefreshing(false);
        }
      });
    }
    if (!feedVisible) {
      return;
    }
    void sessionVoteSummaries.refetch();
    void tickVoteSummaries.refetch();
    if (isAuthenticated) {
      void feed.refetch();
    }
  }, [
    queryClient,
    ringsVisible,
    sessionCardVisible,
    playlistsVisible,
    projectBetaVisible,
    betaVisible,
    newBenchmarksVisible,
    gymVisible,
    feedVisible,
    feed,
    isAuthenticated,
    sessionVoteSummaries,
    tickVoteSummaries,
  ]);

  return { handleRefresh, sectionsRefreshing };
}
