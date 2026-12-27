import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ATTACH_BETA_LINK,
  GET_BETA_LINKS,
  type AttachBetaLinkMutationResponse,
  type AttachBetaLinkMutationVariables,
  type GetBetaLinksQueryResponse,
  type GetBetaLinksQueryVariables,
} from '@boardsesh/graphql/operations/beta-links';
import { dedupeBetaLinks } from '@boardsesh/shared-schema';
import { mapBetaLinks } from '../../beta-video-url';
import { refreshHostedLists } from '../../climb-videos/video-lists';
import { getHttpClient } from '../client';

/** A climb's beta videos. `enabled: false` still hands back a cached answer, without asking for one. */
export function useBetaLinks(boardType: string, climbUuid: string, enabled = true) {
  return useQuery({
    queryKey: ['betaLinks', boardType, climbUuid],
    queryFn: () =>
      getHttpClient().request<GetBetaLinksQueryResponse, GetBetaLinksQueryVariables>(GET_BETA_LINKS, {
        boardType,
        climbUuid,
      }),
    select: (data) => dedupeBetaLinks(mapBetaLinks(data.betaLinks)),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useAttachBetaLink() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: AttachBetaLinkMutationVariables['input']) =>
      getHttpClient().request<AttachBetaLinkMutationResponse, AttachBetaLinkMutationVariables>(ATTACH_BETA_LINK, {
        input,
      }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['betaLinks', vars.boardType, vars.climbUuid] });
      // A video of theirs on this climb now stands in for the link, and says so.
      refreshHostedLists(queryClient);
    },
  });
}
