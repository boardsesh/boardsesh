'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionUserId, useWsAuthToken } from './use-ws-auth-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { GET_SESSION_DETAIL, type GetSessionDetailQueryResponse } from '@boardsesh/graphql/operations/activity-feed';
import type { SessionDetail } from '@boardsesh/shared-schema';

export const SESSION_DETAIL_QUERY_KEY = (sessionId: string) => ['sessionDetail', sessionId] as const;

type UseSessionDetailOptions = {
  sessionId?: string;
  initialData?: SessionDetail | null;
  enabled?: boolean;
};

export function useSessionDetail({ sessionId, initialData, enabled = true }: UseSessionDetailOptions) {
  const { token, isAuthenticated, isLoading: authLoading } = useWsAuthToken();
  const viewer = useSessionUserId();
  const queryClient = useQueryClient();
  const tokenMissing = !!viewer && !(isAuthenticated && token);
  const queryKey = [...SESSION_DETAIL_QUERY_KEY(sessionId ?? ''), viewer];

  const query = useQuery<SessionDetail | null>({
    queryKey,
    queryFn: async () => {
      const client = createGraphQLHttpClient(token);
      const data = await client.request<GetSessionDetailQueryResponse>(GET_SESSION_DETAIL, {
        sessionId,
      });
      return data.sessionDetail;
    },
    enabled: enabled && !!sessionId && !authLoading && !tokenMissing && (!!viewer || !initialData),
    staleTime: 30_000,
    // Live updates arrive via SessionStatsUpdated cache patches, so a
    // window-focus refetch would only race the WS feed and reintroduce flicker.
    refetchOnWindowFocus: false,
    // The server-rendered copy is the signed-out projection, so it is stale
    // from the start: a signed-in viewer refetches as soon as their token is in,
    // and a fellow member of the session then sees everyone in it by name. The
    // guest stays on any provided public copy or loads it directly.
    ...(initialData
      ? {
          initialData,
          initialDataUpdatedAt: 0,
        }
      : {}),
  });

  if (enabled && tokenMissing) {
    return {
      session: initialData ?? null,
      isLoading: authLoading,
      retry: () => queryClient.invalidateQueries({ queryKey: ['wsAuthToken'] }),
      isError: !authLoading,
    };
  }
  return {
    session: enabled ? (query.data ?? null) : (initialData ?? null),
    isLoading: query.isLoading || (authLoading && !initialData),
    retry: query.refetch,
    isError: query.isError,
  };
}
