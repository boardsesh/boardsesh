import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { crewVideoRingsKey, VIDEO_LIST_STALE_MS } from '../../lib/climb-videos/video-lists';
import { rememberHadRings, useCrewRingsMemory } from '../../lib/crew-rings-memory';
import { useFollowedLiveSessions } from '../../lib/graphql/hooks/use-live-sessions';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { crewVideoRings, type CrewVideoRing } from '../../lib/video-post/climb-video-requests';
import { videoWatches } from '../../lib/video-watches/video-watches';
import { useAuth } from '../../providers/auth-provider';
import type { LiveCardModel } from '../live-sessions/live-session-model';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { crewRings, type CrewRingItem } from './crew-rings';

const NO_SESSIONS: readonly LiveCardModel[] = [];
const NO_VIDEOS: readonly CrewVideoRing[] = [];
const NO_RINGS: readonly CrewRingItem[] = [];

// Nobody tells when it changes. It is read again with every draw, and coming back to Home is one.
const neverTold = () => () => {};
const isHistoryOffNow = () => videoWatches.thinksItIsOff;

export type CrewRings = {
  viewerId: string | undefined;
  rings: readonly CrewRingItem[];
  /** The first answers are on their way, and there were rings last time: the row keeps its place. */
  isHoldingPlace: boolean;
  /** Everything that was asked is in, so an empty row really is empty. */
  isSettled: boolean;
};

/**
 * One request for who is on a wall and one for who posted videos, and neither for somebody who is signed out or
 * follows nobody. A climber who may not watch videos only gets the live ones.
 */
export function useCrewRings(): CrewRings {
  const { isAuthenticated } = useAuth();
  const generation = useAuthGeneration();
  const isFocused = useIsFocused();
  const isOffline = useIsOffline();
  const { userId } = useStoredUserId(isAuthenticated);
  const viewerId = isAuthenticated ? userId : undefined;
  const { hadRings, marks } = useCrewRingsMemory(viewerId);

  // Rings last time prove that they follow somebody. Without those the count goes first. Nobody loses their rings
  // over a count that didn't arrive.
  const follows = usePublicProfile(viewerId, isFocused && !hadRings);
  const followingCount = follows.data?.followingCount;
  const followsSomebody =
    followingCount === undefined ? hadRings || follows.isSuccess || follows.isError : followingCount > 0;
  const asks = viewerId !== undefined && followsSomebody;

  const live = useFollowedLiveSessions(null, asks);
  const { canWatch, isAsking } = useClimbVideoAccess();
  const asksVideos = asks && canWatch;
  const videos = useQuery({
    queryKey: crewVideoRingsKey(generation),
    queryFn: crewVideoRings,
    enabled: asksVideos && isFocused,
    staleTime: VIDEO_LIST_STALE_MS,
  });

  // Who was live a while ago says nothing, so without a signal only the videos stay.
  const sessions = asks && !isOffline ? (live.data ?? NO_SESSIONS) : NO_SESSIONS;
  const videoRings = asksVideos ? (videos.data ?? NO_VIDEOS) : NO_VIDEOS;
  const gone = useGoneVideos();
  const isHistoryOff = useSyncExternalStore(neverTold, isHistoryOffNow, isHistoryOffNow);
  const rings = useMemo(
    () => crewRings({ viewerId, sessions, videoRings, gone, marks: isHistoryOff ? marks : null }),
    [viewerId, sessions, videoRings, gone, marks, isHistoryOff],
  );

  // One failure is an answer too: what comes after a retry can still join the row.
  const isLiveIn = live.data !== undefined || live.failureCount > 0;
  const areVideosIn = asksVideos ? videos.data !== undefined || videos.failureCount > 0 : !isAsking;
  const isWaiting = asks && !isOffline && !(isLiveIn && areVideosIn);
  const isSettled = asks && !isOffline && live.isSuccess && (asksVideos ? videos.isSuccess : !isAsking);
  const hasRings = rings.length > 0;
  useEffect(() => {
    if (isSettled && viewerId !== undefined) {
      rememberHadRings(viewerId, hasRings);
    }
  }, [isSettled, viewerId, hasRings]);

  return { viewerId, rings: isWaiting ? NO_RINGS : rings, isHoldingPlace: isWaiting && hadRings, isSettled };
}
