import { useQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useAuth } from '../../providers/auth-provider';
import { blockedUsersKey } from './blocked-users';
import { blockedUsers } from './user-block-requests';

const STALE_AFTER_MS = 5 * 60_000;

/** Everyone this climber blocks, latest first. */
export function useBlockedUsers({ refetchOnMount = true }: { refetchOnMount?: boolean | 'always' } = {}) {
  const { isAuthenticated } = useAuth();
  const generation = useAuthGeneration();
  return useQuery({
    queryKey: blockedUsersKey(generation),
    queryFn: blockedUsers,
    enabled: isAuthenticated,
    staleTime: STALE_AFTER_MS,
    refetchOnMount,
  });
}

/**
 * Whether this climber blocks them. Undefined until we know. Never the other way round: nobody is told
 * that somebody blocks them.
 */
export function useIsBlocked(userId: string | undefined): boolean | undefined {
  const { data, isLoading } = useBlockedUsers();
  if (data) {
    return data.some(({ id }) => id === userId);
  }
  return isLoading ? undefined : false;
}
