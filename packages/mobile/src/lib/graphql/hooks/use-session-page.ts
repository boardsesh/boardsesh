import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  GET_SESSION_DETAIL,
  GET_SESSION_DETAIL_WITH_ARTWORK,
  GET_SESSION_PAGE,
  type GetSessionDetailQueryResponse,
} from '@boardsesh/graphql/operations';
import { useAuthGeneration } from '../../../hooks/use-auth-generation';
import { canRenewLinks } from '../../climb-videos/crew-posters';
import { rowsOfSessionPage } from '../../climb-videos/session-page-videos';
import { sessionPageKey } from '../../climb-videos/video-lists';
import { listening } from '../../video-post/climb-video-requests';
import { useSessionArtworkRequest } from './use-session-artwork-request';

const STALE_MS = 30_000;

/** A server from before the page had videos. It names every field that it does not know. */
const knowsNoVideos = (error: unknown) =>
  error instanceof Error && /Cannot query field "(?:videos|gymName)" on type "SessionDetail"/.test(error.message);

/**
 * A session with its videos and where it was, for its own page. `useSessionDetail` is the same session without them,
 * for the screens that only count. Both keys start alike, so whoever refreshes a session refreshes its page.
 */
export function useSessionPage(sessionId: string | undefined) {
  const request = useSessionArtworkRequest();
  // Who may watch what depends on who is asking.
  const generation = useAuthGeneration();
  const client = useQueryClient();
  return useQuery({
    queryKey: sessionPageKey(generation, sessionId),
    queryFn: async () => {
      const hear = listening();
      const variables = { sessionId };
      const { sessionDetail } = await request<GetSessionDetailQueryResponse>(GET_SESSION_PAGE, variables).catch(
        (error: unknown) => {
          if (!knowsNoVideos(error)) {
            throw error;
          }
          return request<GetSessionDetailQueryResponse>(GET_SESSION_DETAIL_WITH_ARTWORK, variables, GET_SESSION_DETAIL);
        },
      );
      hear(rowsOfSessionPage(sessionDetail));
      return sessionDetail;
    },
    enabled: !!sessionId,
    // The session screen can have it already, without its videos. That opens the page at once, and without signal.
    initialData: () =>
      client.getQueryData<GetSessionDetailQueryResponse['sessionDetail']>(['sessionDetail', sessionId]) ?? undefined,
    initialDataUpdatedAt: 0,
    staleTime: STALE_MS,
  });
}

/** Asks for the page again when the links to its stills can have run out. Not while it is on its way already. */
export function renewSessionStills(client: QueryClient, generation: number, sessionId: string): void {
  const queryKey = sessionPageKey(generation, sessionId);
  const state = client.getQueryState(queryKey);
  if (state?.fetchStatus === 'idle' && canRenewLinks(state.dataUpdatedAt, state.errorUpdatedAt)) {
    void client.refetchQueries({ queryKey, exact: true });
  }
}
