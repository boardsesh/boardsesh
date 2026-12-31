import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { climbVideoAccess, type ClimbVideoAccess } from '../../lib/video-post/climb-video-requests';
import { keepAccess, readKeptAccess } from '../../lib/video-post/kept-access';
import { videoAccessKey } from '../../lib/video-post/video-access-key';
import { useAuth } from '../../providers/auth-provider';

const NO_ACCESS: ClimbVideoAccess = {
  canPost: false,
  canWatch: false,
  commentsOpen: false,
  rulesAccepted: false,
  rulesVersion: 0,
  postingStopped: false,
};
const STALE_AFTER_MS = 5 * 60_000;

/**
 * Signed-out viewers can watch public beta. Only signed-in viewers may keep an
 * account-scoped answer for posting when the app starts offline.
 */
export function useClimbVideoAccess(): ClimbVideoAccess & {
  /** Nobody knows yet: the very first answer is still on its way. */
  isAsking: boolean;
  /** False too when there was no signal to ask with, or the server didn't answer. */
  isKnown: boolean;
} {
  const { isAuthenticated, isLoading: isSigningIn } = useAuth();
  const generation = useAuthGeneration();
  const enabled = canCompareVideos && !isSigningIn;
  const { userId } = useStoredUserId(enabled && isAuthenticated);
  const { data, isLoading } = useQuery({
    queryKey: videoAccessKey(generation),
    queryFn: climbVideoAccess,
    enabled,
    staleTime: STALE_AFTER_MS,
  });
  const kept = useMemo(
    () => (enabled && isAuthenticated && userId ? readKeptAccess(userId) : null),
    [enabled, isAuthenticated, userId],
  );
  useEffect(() => {
    if (isAuthenticated && data && userId) {
      keepAccess(userId, data);
    }
  }, [isAuthenticated, data, userId]);
  const known = enabled ? (data ?? kept) : null;
  const access = isAuthenticated
    ? known
    : { ...NO_ACCESS, canWatch: known?.canWatch === true, commentsOpen: known?.commentsOpen === true };
  return { ...(access ?? NO_ACCESS), isAsking: known === null && isLoading, isKnown: !enabled || known !== null };
}
