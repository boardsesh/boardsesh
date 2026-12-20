import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  SAVE_CLIMB_MUTATION,
  UPDATE_CLIMB_MUTATION,
  type SaveClimbMutationVariables,
  type SaveClimbMutationResponse,
  type UpdateClimbMutationVariables,
  type UpdateClimbMutationResponse,
} from '@boardsesh/graphql/operations/new-climb-feed';
import type { BoardName, UpdateClimbInput } from '@boardsesh/shared-schema';
import { GraphQLMutationTimeoutError } from '@boardsesh/graphql-client';
import { useBoardAdapter, type BoardAdapter } from './adapter';
import {
  isDuplicateClimbError,
  toSaveClimbInput,
  type ClimbAuthoringBoard,
  type SaveClimbOptions,
  type SaveClimbResponse,
  type UpdateClimbResponse,
} from './climb-helpers';

// Both operations return a single result. A socket can drop between the
// confirmed write and its completion frame, including during create recovery.
function climbWriteOptions(authEpoch: number | undefined) {
  return { resolveOnNext: true, ...(authEpoch !== undefined ? { authEpoch } : {}) };
}

/**
 * Save a new climb via GraphQL WS mutation. Auth-gated; throws on
 * unauthenticated or no-board callers (kept as plain `Error` because
 * shared code can't reach platform i18n). Caller-side `onError` is
 * recommended for user-facing feedback; the adapter's `showError` is the
 * generic fallback toast.
 */
export function useSaveClimb(boardName: BoardName | null) {
  const {
    isAuthenticated,
    executeWs,
    showError,
    afterClimbWrite,
    captureAuthEpoch,
    isAuthEpochCurrent,
    saveClimbOffline,
  } = useBoardAdapter();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['saveClimb'],
    mutationFn: async (options: SaveClimbOptions): Promise<SaveClimbResponse> => {
      if (!isAuthenticated) {
        throw new Error('Authentication required to create climbs');
      }
      const editorBoardName = options.editorBoard?.boardName ?? boardName;
      if (!editorBoardName) {
        throw new Error('No board selected');
      }

      const variables: SaveClimbMutationVariables = { input: toSaveClimbInput(editorBoardName, options) };
      const authEpoch = captureAuthEpoch?.();
      const queued = await saveClimbOffline?.(variables.input, { queryClient });
      if (queued) {
        return queued;
      }
      const result = await executeWs<SaveClimbMutationResponse, SaveClimbMutationVariables>(
        { query: SAVE_CLIMB_MUTATION, variables },
        climbWriteOptions(authEpoch),
      );
      let savedClimb: SaveClimbResponse = result.saveClimb;
      if (result.saveClimb.replayed) {
        if (authEpoch !== undefined && isAuthEpochCurrent?.(authEpoch) === false) {
          throw new Error('Account changed while recovering climb save');
        }
        // A lost create response can leave the editor open. The climber may
        // have changed the form before retrying with its durable UUID. The
        // create replay only acknowledges the original write, so apply the
        // submitted form before reporting that these edits were saved.
        const { layoutId: _layoutId, ...editableInput } = variables.input;
        const updateResult = await executeWs<UpdateClimbMutationResponse, UpdateClimbMutationVariables>(
          {
            query: UPDATE_CLIMB_MUTATION,
            variables: { input: { ...editableInput, uuid: result.saveClimb.uuid } },
          },
          climbWriteOptions(authEpoch),
        );
        savedClimb = updateResult.updateClimb;
      }
      if (authEpoch === undefined || isAuthEpochCurrent?.(authEpoch) !== false) {
        try {
          await afterClimbWrite?.({
            boardType: variables.input.boardType,
            climbUuid: result.saveClimb.uuid,
            layoutId: variables.input.layoutId,
            sizeId: variables.input.sizeId ?? undefined,
            sprayWallUuid: options.spray_wall_uuid,
            authEpoch,
          });
        } catch {
          // The server committed successfully. A local refresh failure must
          // never make the editor retry a successful create as a second climb.
          showError?.('localClimbRefreshFailed');
        }
      }
      return savedClimb;
    },
    onSuccess: () => {
      // A new climb may appear in search results and "my climbs" lists.
      // Bust those so the freshly published climb shows up without a manual
      // reload. The mobile climb library reads ['infiniteSearchClimbs'] plus
      // ['searchClimbsCount']; ['searchClimbs'] is the paged web/other-surface
      // variant. Climb-detail caches are also touched in case a user
      // pre-fetched the detail page (e.g. via deep link) before publishing.
      void queryClient.invalidateQueries({ queryKey: ['searchClimbs'] });
      void queryClient.invalidateQueries({ queryKey: ['infiniteSearchClimbs'] });
      void queryClient.invalidateQueries({ queryKey: ['searchClimbsCount'] });
      void queryClient.invalidateQueries({ queryKey: ['climb'] });
      void queryClient.invalidateQueries({ queryKey: ['myClimbs'] });
    },
    onError: (err) => {
      // Duplicate-publish rejections render a richer inline UX at the form
      // level, so suppress the generic toast and let the caller handle it.
      if (isDuplicateClimbError(err)) {
        return;
      }
      showError?.('saveClimbFailed');
    },
  });
}

/**
 * Update an existing climb. Only the owner may call this, and only while
 * the climb is still a draft or within 24h of first publish — backend
 * enforces both rules.
 */
export type UpdateClimbOptions = UpdateClimbInput & {
  editorBoard?: ClimbAuthoringBoard;
  onlineAttempt?: { retry: boolean; onStart: () => void };
};

// On resume the deadline can fire before a socket delivers its reply. Check
// the original receipt once over HTTP. Never resend an edit automatically:
// it might not have reached the server, and newer work could now be there.
async function confirmTimedOutEdit(
  error: unknown,
  { uuid, boardType, clientMutationId, sprayWallUuid }: UpdateClimbInput,
  authEpoch: number | undefined,
  { isAuthEpochCurrent, readClimbUpdateReceipt }: BoardAdapter,
): Promise<UpdateClimbMutationResponse> {
  if (
    !(error instanceof GraphQLMutationTimeoutError) ||
    error.operationName !== 'UpdateClimb' ||
    !clientMutationId ||
    !readClimbUpdateReceipt ||
    authEpoch === undefined ||
    !isAuthEpochCurrent?.(authEpoch)
  ) {
    throw error;
  }

  // Bound the extra wait even if HTTP deadlines are disabled or the transport
  // ignores cancellation. A failed confirmation preserves the original error.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
      controller.abort();
    }, 2_000);
  });
  try {
    const receipt = await Promise.race([
      readClimbUpdateReceipt({ clientMutationId, climbUuid: uuid, boardType, sprayWallUuid }, controller.signal),
      deadline,
    ]);
    if (receipt?.uuid === uuid && typeof receipt.isDraft === 'boolean' && isAuthEpochCurrent(authEpoch)) {
      return { updateClimb: receipt };
    }
  } catch {
    // An older API or lost connection cannot confirm this edit.
  } finally {
    clearTimeout(timer);
  }
  throw error;
}

export function useUpdateClimb() {
  const adapter = useBoardAdapter();
  const {
    isAuthenticated,
    executeWs,
    showError,
    afterClimbWrite,
    captureAuthEpoch,
    isAuthEpochCurrent,
    updateClimbOffline,
  } = adapter;
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['updateClimb'],
    mutationFn: async ({
      editorBoard,
      clientMutationId,
      onlineAttempt,
      ...input
    }: UpdateClimbOptions): Promise<UpdateClimbResponse> => {
      if (!isAuthenticated) {
        throw new Error('Authentication required to update climbs');
      }

      const scopedInput = editorBoard
        ? { ...input, boardType: editorBoard.boardName, sizeId: editorBoard.sizeId }
        : input;
      const authEpoch = captureAuthEpoch?.();
      // The outbox owns its operation IDs. Once this exact edit was sent over
      // the socket, retry it there so the server can acknowledge its receipt.
      if (!onlineAttempt?.retry) {
        const queued = await updateClimbOffline?.(scopedInput, { queryClient });
        if (queued) {
          return queued;
        }
      }
      if (authEpoch !== undefined && isAuthEpochCurrent?.(authEpoch) === false) {
        throw new Error('Account changed while saving climb');
      }
      const variables: UpdateClimbMutationVariables = {
        input: clientMutationId === undefined ? scopedInput : { ...scopedInput, clientMutationId },
      };
      onlineAttempt?.onStart();
      const result = await executeWs<UpdateClimbMutationResponse, UpdateClimbMutationVariables>(
        { query: UPDATE_CLIMB_MUTATION, variables },
        climbWriteOptions(authEpoch),
      ).catch((error: unknown) => confirmTimedOutEdit(error, variables.input, authEpoch, adapter));
      if (authEpoch === undefined || isAuthEpochCurrent?.(authEpoch) !== false) {
        try {
          await afterClimbWrite?.({
            boardType: variables.input.boardType,
            climbUuid: result.updateClimb.uuid,
            ...(editorBoard ? { layoutId: editorBoard.layoutId, sizeId: editorBoard.sizeId } : {}),
            sprayWallUuid: variables.input.sprayWallUuid ?? undefined,
            authEpoch,
          });
        } catch {
          showError?.('localClimbRefreshFailed');
        }
      }
      return result.updateClimb;
    },
    onSuccess: (result, { editorBoard }) => {
      // Refresh the climb's detail cache and any list it appears in — the
      // mobile library's ['infiniteSearchClimbs'] / ['searchClimbsCount'] as
      // well as the paged ['searchClimbs'] web/other-surface variant.
      void queryClient.invalidateQueries({ queryKey: editorBoard ? ['climb'] : ['climb', result.uuid] });
      void queryClient.invalidateQueries({ queryKey: ['searchClimbs'] });
      void queryClient.invalidateQueries({ queryKey: ['infiniteSearchClimbs'] });
      void queryClient.invalidateQueries({ queryKey: ['searchClimbsCount'] });
      void queryClient.invalidateQueries({ queryKey: ['myClimbs'] });
    },
    onError: () => {
      showError?.('updateClimbFailed');
    },
  });
}
