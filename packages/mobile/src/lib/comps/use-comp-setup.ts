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
import { COMP_SETUP_QUERY_ROOT, compSetupQueryKey, gymCompsQueryKey } from './comp-query-keys';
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

/**
 * Setup writes run one at a time, in the order they were sent. Each answer is
 * read after its own commit, so two writes in flight together could answer out
 * of order and put an older roster back on screen.
 */
const COMP_SETUP_WRITE_SCOPE = { id: 'comp-setup-write' };

/**
 * The writes that change what the gym's comp list shows (name, start, status,
 * category count). A check-in or a ladder edit leaves the list alone.
 */
const GYM_LIST_ACTIONS: ReadonlySet<CompSetupAction> = new Set([
  'createComp',
  'updateComp',
  'scheduleComp',
  'cancelComp',
  'addCompCategory',
  'deleteCompCategory',
]);

/**
 * Writes a setup answer into the cache. Pass `refreshGymList: false` when the
 * write cannot change the gym's comp list.
 */
export function storeCompSetup(
  queryClient: QueryClient,
  setup: CompSetup,
  options: { refreshGymList?: boolean } = {},
): void {
  queryClient.setQueryData(compSetupQueryKey(setup.uuid), setup);
  if (options.refreshGymList ?? true) {
    void queryClient.invalidateQueries({ queryKey: gymCompsQueryKey(setup.gymUuid) });
  }
}

/**
 * Before a write: drop any setup read still in flight, so it can't land after
 * the write's answer. After a refused write: read the comp again, because the
 * refusal usually means another phone changed it.
 */
function cancelSetupReads(queryClient: QueryClient) {
  return queryClient.cancelQueries({ queryKey: [COMP_SETUP_QUERY_ROOT] });
}

function refreshSetupReads(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: [COMP_SETUP_QUERY_ROOT] });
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
 * (`extractGraphqlMessage`) for the screen to show inline, and re-read the
 * comp so the screen catches up with whatever made the server say no.
 */
export function useCompSetupActions() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: runCompSetupAction,
    scope: COMP_SETUP_WRITE_SCOPE,
    onMutate: () => cancelSetupReads(queryClient),
    onSuccess: (setup, request) =>
      storeCompSetup(queryClient, setup, { refreshGymList: GYM_LIST_ACTIONS.has(request.action) }),
    onError: () => refreshSetupReads(queryClient),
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
    scope: COMP_SETUP_WRITE_SCOPE,
    onMutate: () => cancelSetupReads(queryClient),
    onSuccess: (result) => storeCompSetup(queryClient, result.comp, { refreshGymList: false }),
    onError: () => refreshSetupReads(queryClient),
  });
}
