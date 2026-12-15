import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  ATTACH_BETA_LINK,
  type AttachBetaLinkMutationResponse,
  type AttachBetaLinkMutationVariables,
} from '@boardsesh/graphql/operations/beta-links';
import { getHttpClient } from '../client';

/** A beta write changes attachment availability, shelves and filtered lists. */
export function invalidateBetaLinkQueries(queryClient: QueryClient, boardType: string, climbUuid: string): void {
  void queryClient.invalidateQueries({ queryKey: ['betaLinks', boardType, climbUuid] });
  for (const queryRoot of [
    'recentBetaLinks',
    'userBetaLinks',
    'userAscentsFeed',
    'userGroupedAscentsFeed',
    'ascentCaptionMatches',
    'sessionDetail',
    'searchClimbs',
    'infiniteSearchClimbs',
    'searchClimbsCount',
    'playlistClimbs',
    'smartPlaylist',
    'playlistSetters',
  ]) {
    void queryClient.invalidateQueries({ queryKey: [queryRoot] });
  }
}

export function useAttachBetaLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AttachBetaLinkMutationVariables['input']) =>
      getHttpClient().request<AttachBetaLinkMutationResponse, AttachBetaLinkMutationVariables>(ATTACH_BETA_LINK, {
        input,
      }),
    onSuccess: (_response, input) => {
      invalidateBetaLinkQueries(queryClient, input.boardType, input.climbUuid);
    },
  });
}
