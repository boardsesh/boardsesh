import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { captureAuthCredentialGeneration, subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { climbVideoAccess, type ClimbVideoAccess } from '../../lib/video-post/climb-video-requests';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag } from '../../providers/feature-flags-provider';

const NO_ACCESS: ClimbVideoAccess = { canPost: false, canWatch: false };
const STALE_AFTER_MS = 5 * 60_000;

/**
 * What this climber may do with climb videos on this phone. Nothing, and without asking the server,
 * for anyone who isn't a tester, isn't signed in, or has an app from before the video player.
 */
export function useClimbVideoAccess(): ClimbVideoAccess {
  const isTester = useFeatureFlag('hosted-beta') === true;
  const { isAuthenticated, isLoading } = useAuth();
  // The next account on this phone never inherits an answer.
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  const enabled = canCompareVideos && isTester && isAuthenticated && !isLoading;
  const { data } = useQuery({
    queryKey: ['climbVideoAccess', generation],
    queryFn: climbVideoAccess,
    enabled,
    staleTime: STALE_AFTER_MS,
  });
  return (enabled && data) || NO_ACCESS;
}
