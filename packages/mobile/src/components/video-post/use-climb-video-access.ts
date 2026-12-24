import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { captureAuthCredentialGeneration, subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { climbVideoAccess, type ClimbVideoAccess } from '../../lib/video-post/climb-video-requests';
import { keepAccess, readKeptAccess } from '../../lib/video-post/kept-access';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag } from '../../providers/feature-flags-provider';

const NO_ACCESS: ClimbVideoAccess = { canPost: false, canWatch: false };
const STALE_AFTER_MS = 5 * 60_000;

/**
 * What this climber may do with climb videos on this phone. Nothing, and without asking the server,
 * for anyone who isn't a tester, isn't signed in, or has an app from before the video player. Until the
 * server answers it is what the server said last time, so it also holds without a signal.
 */
export function useClimbVideoAccess(): ClimbVideoAccess & {
  /** Nobody knows yet: the very first answer is still on its way. */
  isAsking: boolean;
} {
  const isTester = useFeatureFlag('hosted-beta') === true;
  const { isAuthenticated, isLoading: isSigningIn } = useAuth();
  // The next account on this phone never inherits an answer.
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  const enabled = canCompareVideos && isTester && isAuthenticated && !isSigningIn;
  const { userId } = useStoredUserId(enabled);
  const { data, isLoading } = useQuery({
    queryKey: ['climbVideoAccess', generation],
    queryFn: climbVideoAccess,
    enabled,
    staleTime: STALE_AFTER_MS,
  });
  const kept = useMemo(() => (enabled && userId ? readKeptAccess(userId) : null), [enabled, userId]);
  useEffect(() => {
    if (data && userId) {
      keepAccess(userId, data);
    }
  }, [data, userId]);
  const known = enabled ? (data ?? kept) : null;
  return { ...(known ?? NO_ACCESS), isAsking: known === null && isLoading };
}
