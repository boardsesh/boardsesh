import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { crewVideoRingsKey, VIDEO_LIST_STALE_MS } from '../../lib/climb-videos/video-lists';
import { hadRingsLastTime, rememberHadRings, useCrewRingsMemory } from '../../lib/crew-rings-memory';
import { useFollowedLiveSessions } from '../../lib/graphql/hooks/use-live-sessions';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { crewVideoRings, type CrewVideoRing } from '../../lib/video-post/climb-video-requests';
import { learnWatchHistoryOnce, videoWatches } from '../../lib/video-watches/video-watches';
import { useAuth } from '../../providers/auth-provider';
import type { LiveCardModel } from '../live-sessions/live-session-model';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { crewRings, type CrewRingItem } from './crew-rings';

const NO_SESSIONS: readonly LiveCardModel[] = [];
const NO_VIDEOS: readonly CrewVideoRing[] = [];
const NO_RINGS: readonly CrewRingItem[] = [];

const toldOfHistory = (listener: () => void) => videoWatches.subscribe(listener);
const isHistoryOffNow = () => videoWatches.thinksItIsOff;

type Question = { data: unknown; failureCount: number; errorUpdateCount: number };

/**
 * The first answer is in, and stays in. One failure is an answer too: what comes after a retry can still join the row.
 * `failureCount` starts over with every new try, and `errorUpdateCount` doesn't.
 */
const isIn = ({ data, failureCount, errorUpdateCount }: Question) =>
  data !== undefined || failureCount > 0 || errorUpdateCount > 0;
/** As above, but a failure only counts when the retries are over. */
const isOver = ({ data, errorUpdateCount }: Question) => data !== undefined || errorUpdateCount > 0;

export type CrewRingsOutcome = 'answered' | 'error' | 'offline' | 'following_nobody';

export type CrewRings = {
  viewerId: string | undefined;
  rings: readonly CrewRingItem[];
  /** It isn't known yet whether there is anybody, and last time doesn't say there was nobody. */
  isHoldingPlace: boolean;
  /** How asking went. Null while it isn't known yet. */
  outcome: CrewRingsOutcome | null;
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
  const { userId, isLoading: isViewerLoading } = useStoredUserId(isAuthenticated);
  const viewerId = isAuthenticated ? userId : undefined;
  const { hadRings, marks } = useCrewRingsMemory(viewerId);

  // Rings last time prove that they follow somebody. Without those the count goes first. Nobody loses their rings
  // over a count that didn't arrive.
  const follows = usePublicProfile(viewerId, isFocused && !hadRings);
  const followingCount = follows.data?.followingCount;
  const followsSomebody =
    followingCount === undefined ? hadRings === true || follows.isSuccess || follows.isError : followingCount > 0;
  const asks = viewerId !== undefined && followsSomebody;

  const live = useFollowedLiveSessions(asks);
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
  const isHistoryOff = useSyncExternalStore(toldOfHistory, isHistoryOffNow, isHistoryOffNow);
  const rings = useMemo(
    () => crewRings({ viewerId, sessions, videoRings, gone, marks: isHistoryOff ? marks : null }),
    [viewerId, sessions, videoRings, gone, marks, isHistoryOff],
  );

  // Another phone can have turned the history off, and a new install or sign-in here knows nothing of it.
  useEffect(() => {
    if (!asksVideos || !isFocused) {
      return;
    }
    // After the effects of this draw: one of them tells `videoWatches` who is signed in.
    const timer = setTimeout(learnWatchHistoryOnce, 0);
    return () => clearTimeout(timer);
  }, [asksVideos, isFocused, generation]);

  const isWaiting = asks && !isOffline && !(isIn(live) && (asksVideos ? isIn(videos) : !isAsking));
  const isSettled = asks && !isOffline && live.isSuccess && (asksVideos ? videos.isSuccess : !isAsking);
  const hasRings = rings.length > 0;
  useEffect(() => {
    if (viewerId !== undefined && (isSettled || followingCount === 0)) {
      rememberHadRings(viewerId, hasRings);
    }
  }, [isSettled, followingCount, viewerId, hasRings]);

  // From the first frame, before even the account is read: a row that comes later would push Climb down.
  const isWaitingForWho = isAuthenticated && viewerId === undefined && isViewerLoading;
  const isWaitingForCount = viewerId !== undefined && !asks && followingCount === undefined;
  const isHoldingPlace =
    !isOffline &&
    (isWaitingForWho ? hadRingsLastTime() : hadRings) !== false &&
    (isWaitingForWho || isWaitingForCount || isWaiting);

  const outcomeNow = (): CrewRingsOutcome | null => {
    if (viewerId === undefined) {
      return null;
    }
    if (isOffline) {
      return 'offline';
    }
    if (!asks) {
      return followingCount === 0 ? 'following_nobody' : null;
    }
    if (!isOver(live) || (asksVideos ? !isOver(videos) : isAsking)) {
      return null;
    }
    return live.data === undefined || (asksVideos && videos.data === undefined) ? 'error' : 'answered';
  };

  return {
    viewerId,
    rings: isWaiting ? NO_RINGS : rings,
    isHoldingPlace,
    outcome: outcomeNow(),
  };
}
