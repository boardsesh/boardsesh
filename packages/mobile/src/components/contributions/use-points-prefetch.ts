// Starts the standing read when the user drawer opens (#8409), so the "Your
// points" row is usually there by the time the drawer is. Without it the row
// arrives after a round trip and pushes Moderation, What's new and About down
// while the climber is reaching for them. A fresh standing (under a minute
// old) is not read again.

import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useAuth } from '../../providers/auth-provider';
import { contributionStandingQueryOptions } from './use-contribution-points';

export function usePointsPrefetch(): () => void {
  const queryClient = useQueryClient();
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  return useCallback(() => {
    if (isAuthenticated && userId) {
      void queryClient.prefetchQuery(contributionStandingQueryOptions(userId));
    }
  }, [queryClient, isAuthenticated, userId]);
}
