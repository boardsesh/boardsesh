'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionUserId, useWsAuthToken } from './use-ws-auth-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { GET_SESSION_DETAIL, type GetSessionDetailQueryResponse } from '@boardsesh/graphql/operations/activity-feed';
import type { SessionDetail } from '@boardsesh/shared-schema';

export const SESSION_DETAIL_QUERY_KEY = (sessionId: string) => ['sessionDetail', sessionId] as const;

export function useSessionDetail({ sessionId }: { sessionId: string }) {
  const { token, isAuthenticated, isLoading: authLoading } = useWsAuthToken();
  const viewer = useSessionUserId();
  const queryClient = useQueryClient();
  const tokenMissing = !!viewer && !(isAuthenticated && token);
  const queryKey = [...SESSION_DETAIL_QUERY_KEY(sessionId), viewer];

  const query = useQuery<SessionDetail | null>({
    queryKey,
    queryFn: async () => {
      const client = createGraphQLHttpClient(token);
      const data = await client.request<GetSessionDetailQueryResponse>(GET_SESSION_DETAIL, {
        sessionId,
      });
      return data.sessionDetail;
    },
    enabled: !!sessionId && !authLoading && !tokenMissing,
    staleTime: 30_000,
    // Live updates arrive via SessionStatsUpdated cache patches, so a
    // window-focus refetch would only race the WS feed and reintroduce flicker.
    refetchOnWindowFocus: false,
  });

  if (tokenMissing) {
    return {
      session: null,
      isLoading: authLoading,
      retry: () => queryClient.invalidateQueries({ queryKey: ['wsAuthToken'] }),
      isError: !authLoading,
    };
  }
  return {
    session: authLoading ? null : (query.data ?? null),
    isLoading: query.isLoading || authLoading,
    retry: query.refetch,
    isError: query.isError,
  };
}
