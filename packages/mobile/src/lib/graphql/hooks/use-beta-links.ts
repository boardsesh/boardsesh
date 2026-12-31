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
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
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

type AttachInput = AttachBetaLinkMutationVariables['input'];
const attachBetaLink = (input: AttachInput) =>
  getHttpClient().request<AttachBetaLinkMutationResponse, AttachBetaLinkMutationVariables>(ATTACH_BETA_LINK, {
    input: { ...input, confirmPublicBeta: true },
  });

/** An attempt, a log that has a link already or is on another climb, and one that is still on this phone only. */
const LOG_WONT_TAKE_IT = [
  'BETA_LINK_TICK_NOT_ASCENT',
  'BETA_LINK_TICK_ALREADY_LINKED',
  'BETA_LINK_TICK_MISMATCH',
  'TICK_NOT_FOUND',
];

/** On the log where that can be, at the angle of that log, and else on the climb without one. */
async function attachToLogOrClimb({ tickUuid, angle, ...link }: AttachInput) {
  if (tickUuid) {
    try {
      return await attachBetaLink({ ...link, tickUuid });
    } catch (error) {
      if (!LOG_WONT_TAKE_IT.some((code) => hasGraphqlErrorCode(error, code))) {
        throw error;
      }
    }
  }
  return attachBetaLink({ ...link, angle });
}

/** `isLogOptional` is for a link that goes on the climb anyway. Without it, a log that can't take the link says why. */
export function useAttachBetaLink({ isLogOptional = false }: { isLogOptional?: boolean } = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: isLogOptional ? attachToLogOrClimb : attachBetaLink,
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['betaLinks', vars.boardType, vars.climbUuid] });
      // A video of theirs on this climb now stands in for the link, and says so.
      refreshHostedLists(queryClient);
    },
  });
}
