import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useAuth } from '../../providers/auth-provider';
import { goneVideos } from '../climb-videos/gone-videos';
import { useGoneVideos } from '../climb-videos/use-gone-videos';
import { blockedUsersKey } from './blocked-users';
import { blockedUsers } from './user-block-requests';

const STALE_AFTER_MS = 5 * 60_000;

/** Everyone this climber blocks, latest first. */
export function useBlockedUsers({ refetchOnMount = true }: { refetchOnMount?: boolean | 'always' } = {}) {
  const { isAuthenticated } = useAuth();
  const generation = useAuthGeneration();
  const blocked = useQuery({
    queryKey: blockedUsersKey(generation),
    queryFn: blockedUsers,
    enabled: isAuthenticated,
    staleTime: STALE_AFTER_MS,
    refetchOnMount,
  });
  const { data } = blocked;
  useEffect(() => {
    if (data) {
      // Another phone of theirs can have unblocked somebody who was blocked on this one.
      goneVideos.showUnblocked((userId) => data.some(({ id }) => id === userId));
    }
  }, [data]);
  return blocked;
}

/**
 * Whether this climber blocks them. Undefined until we know. Never the other way round: nobody is told
 * that somebody blocks them.
 */
export function useIsBlocked(userId: string | undefined): boolean | undefined {
  const { data, isLoading } = useBlockedUsers();
  const gone = useGoneVideos();
  if (data) {
    return data.some(({ id }) => id === userId);
  }
  // Blocked on this phone while the list was not there: their videos went at once, and so does the rest.
  if (userId !== undefined && gone.has(userId)) {
    return true;
  }
  return isLoading ? undefined : false;
}
