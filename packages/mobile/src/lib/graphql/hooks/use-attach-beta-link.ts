import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ATTACH_BETA_LINK,
  type AttachBetaLinkMutationVariables,
  type AttachBetaLinkMutationResponse,
} from '@boardsesh/graphql/operations/beta-links';
import { getHttpClient } from '../client';
import { invalidateBetaClimbQueries } from '../invalidate-beta-climb-queries';

export function useAttachBetaLink() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: AttachBetaLinkMutationVariables['input']) =>
      getHttpClient().request<AttachBetaLinkMutationResponse, AttachBetaLinkMutationVariables>(ATTACH_BETA_LINK, {
        input,
      }),
    onSuccess: (_data, vars) => {
      invalidateBetaClimbQueries(queryClient, vars.boardType, vars.climbUuid);
    },
  });
}
