import { useQuery } from '@tanstack/react-query';
import {
  GET_MY_CLIMB_OPINION,
  type GetMyClimbOpinionQueryResponse,
  type GetMyClimbOpinionQueryVariables,
} from '@boardsesh/graphql/operations';
import { getDatabaseHandle } from '../db';
import { mergeOpinions, readClimbOpinionState } from '../db/queries/get-climb-opinion-local';
import { getHttpClient } from '../lib/graphql/client';
import { useAuth } from '../providers/auth-provider';
import { useOfflineDownloadsEnabled } from '../providers/feature-flags-provider';
import { useStoredUserId } from './use-current-user-id';

/** The log form is the only single-climb reader. Lists use batched tick data. */
export function useClimbOpinion(key: GetMyClimbOpinionQueryVariables, visible: boolean) {
  const { isAuthenticated } = useAuth();
  const offline = useOfflineDownloadsEnabled();
  const { userId } = useStoredUserId(visible && isAuthenticated);
  const enabled = visible && isAuthenticated && !!userId && !!key.climbUuid && !!key.boardType;
  // The prefix lets the tick adapter, pull and outbox all invalidate both reads.
  // Keep owner and angle in the key. Never carry a previous angle as placeholder.
  const prefix = ['localTicks', key.climbUuid, key.boardType, 'opinion', key.angle, userId] as const;
  const local = useQuery({
    queryKey: [...prefix, 'local'],
    enabled: enabled && offline,
    staleTime: 0,
    networkMode: 'always',
    queryFn: async () => {
      const db = getDatabaseHandle();
      return db && userId ? readClimbOpinionState(db, userId, key) : null;
    },
  });
  const remote = useQuery({
    queryKey: [...prefix, 'remote'],
    enabled,
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const response = await getHttpClient().request<GetMyClimbOpinionQueryResponse>(GET_MY_CLIMB_OPINION, key);
      return response.getMyClimbOpinion;
    },
  });
  // A successful null response means the server has disabled opinion reads.
  if (!enabled || (!remote.isError && remote.data === null)) {
    return null;
  }
  const state = offline ? local.data : null;
  if ((remote.isError || remote.fetchStatus === 'paused') && (state?.complete || state?.cached)) {
    return mergeOpinions(state.pending, state.cached);
  }
  return mergeOpinions(state?.pending ?? null, remote.data ?? state?.cached ?? null);
}
