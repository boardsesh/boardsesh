import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  GET_COMP_SETUP,
  IMPORT_COMP_LADDER,
  type CompLadderImport,
  type CompSetup,
  type GetCompSetupQueryResponse,
  type GetCompSetupQueryVariables,
  type ImportCompLadderMutationResponse,
  type ImportCompLadderMutationVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { compSetupQueryKey, gymCompsQueryKey } from './comp-query-keys';
import {
  COMP_SETUP_ACTION_DOCUMENTS,
  type CompSetupAction,
  type CompSetupActionRequest,
  type CompSetupActionVariables,
} from './comp-setup-actions';

export async function fetchCompSetup(compUuid: string): Promise<CompSetup | null> {
  const variables: GetCompSetupQueryVariables = { compUuid };
  const response = await getHttpClient().request<GetCompSetupQueryResponse>(GET_COMP_SETUP, variables);
  return response.compSetup;
}

/**
 * The staff view of one comp, or null when the caller isn't its staff (or the
 * server's flag is off). Every setup write replaces this entry with its answer.
 */
export function useCompSetup(compUuid: string | null | undefined, options: { enabled: boolean }) {
  return useQuery({
    queryKey: compSetupQueryKey(compUuid),
    queryFn: () => fetchCompSetup(compUuid as string),
    enabled: options.enabled && Boolean(compUuid),
  });
}

/** Writes a setup answer into the cache and refreshes the gym's list. */
export function storeCompSetup(queryClient: QueryClient, setup: CompSetup): void {
  queryClient.setQueryData(compSetupQueryKey(setup.uuid), setup);
  void queryClient.invalidateQueries({ queryKey: gymCompsQueryKey(setup.gymUuid) });
}

export async function runCompSetupAction(request: CompSetupActionRequest): Promise<CompSetup> {
  const response = await getHttpClient().request<Partial<Record<CompSetupAction, CompSetup>>>(
    COMP_SETUP_ACTION_DOCUMENTS[request.action],
    request.variables,
  );
  const setup = response[request.action];
  if (!setup) {
    throw new Error(`${request.action} answered without a comp`);
  }
  return setup;
}

/**
 * Every setup write that answers `CompSetup`, behind one mutation:
 * `run('scheduleComp', { compUuid })` resolves to the new comp and stores it.
 * `pendingAction` names the write in flight so a screen can show its spinner
 * on the right row. Rejections carry the server's message
 * (`extractGraphqlMessage`) for the screen to show inline.
 */
export function useCompSetupActions() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: runCompSetupAction,
    onSuccess: (setup) => storeCompSetup(queryClient, setup),
  });
  const { mutateAsync } = mutation;
  const run = useCallback(
    <Action extends CompSetupAction>(action: Action, variables: CompSetupActionVariables[Action]) =>
      mutateAsync({ action, variables } as CompSetupActionRequest),
    [mutateAsync],
  );
  return {
    run,
    isPending: mutation.isPending,
    pendingAction: mutation.isPending ? (mutation.variables?.action ?? null) : null,
  };
}

/**
 * "Add climbs from a playlist": the server copies the playlist's climbs onto
 * the ladder once and says how many it added and skipped.
 */
export function useImportCompLadder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables: ImportCompLadderMutationVariables): Promise<CompLadderImport> => {
      const response = await getHttpClient().request<ImportCompLadderMutationResponse>(IMPORT_COMP_LADDER, variables);
      return response.importCompLadder;
    },
    onSuccess: (result) => storeCompSetup(queryClient, result.comp),
  });
}
