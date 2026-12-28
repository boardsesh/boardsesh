// The gym picks editor's reads and its one write. Online only, like the rest of
// a gym's staff tools: picks have no table on the phone.
//
// Its own module, not the hooks barrel, so the screen's tests can import it.

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GYM_PICKS_FOR_EDITOR,
  GYM_PICK_OPTIONS,
  SET_GYM_PICKS,
  type GymPickForEditor,
  type GymPickOptionForEditor,
  type GymPickOptionsQueryResponse,
  type GymPickOptionsQueryVariables,
  type GymPicksForEditorQueryResponse,
  type GymPicksForEditorQueryVariables,
  type SetGymPicksMutationResponse,
  type SetGymPicksMutationVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../../lib/graphql/client';
import { extractGraphqlCode, isGraphqlRateLimitedError } from '../../lib/graphql/extract-error-message';
import { useToast } from '../../providers/toast-provider';
import { gymPicksErrorKind, toSetGymPicksInput, type GymPicksErrorKind } from './gym-picks-editor-model';

export const gymPicksEditorQueryKey = (gymUuid: string) => ['gymPicksForEditor', gymUuid] as const;

/**
 * The gym page's own picks read (slice 2b) keys under `['gymPicks', gymUuid, …]`.
 * A save refreshes it by this prefix, so the page shows the new order on the way back.
 */
const gymPageGymPicksKey = (gymUuid: string) => ['gymPicks', gymUuid] as const;

/** The picks in climber order, every one of them: staff also get those hidden from climbers. */
export function useGymPicksForEditor(gymUuid: string, enabled: boolean) {
  return useQuery({
    queryKey: gymPicksEditorQueryKey(gymUuid),
    queryFn: async () => {
      const response = await getHttpClient().request<GymPicksForEditorQueryResponse, GymPicksForEditorQueryVariables>(
        GYM_PICKS_FOR_EDITOR,
        { gymUuid },
      );
      return response.gymPicks;
    },
    enabled,
  });
}

/** Plain copy for a failed save or options read. Literal keys, so the catalogue checks can see them. */
export function useGymPicksErrorCopy(): (error: unknown) => string {
  const { t } = useTranslation('boards');
  const messages = useMemo<Record<GymPicksErrorKind, string>>(
    () => ({
      limit: t('mobile.gymPicksEditor.errors.limit'),
      closed: t('mobile.gymPicksEditor.errors.closed'),
      rateLimited: t('mobile.gymPicksEditor.errors.rateLimited'),
      notPublic: t('mobile.gymPicksEditor.errors.notPublic'),
      doesNotFit: t('mobile.gymPicksEditor.errors.doesNotFit'),
      generic: t('mobile.gymPicksEditor.errors.generic'),
    }),
    [t],
  );
  return useCallback(
    (error: unknown) => messages[gymPicksErrorKind(extractGraphqlCode(error), isGraphqlRateLimitedError(error))],
    [messages],
  );
}

type SaveContext = { previous: GymPickForEditor[] | undefined };

/**
 * Saves the whole ordered list at once. The editor shows the new list straight
 * away. When the last save in the queue fails, the editor puts the list before
 * it back, re-reads the server's list and says why in one toast.
 *
 * Saves for one gym run one after another (`scope`), each carrying the list as
 * it stood after the edits before it, so quick taps never land out of order.
 * Only the last save in the queue writes the server's answer over the cache:
 * an earlier answer would undo the edits still waiting behind it.
 *
 * `onSaved` runs with the server's list after every save that succeeds, queued
 * or not (a callback passed to `mutate` only runs for the last call).
 */
export function useSaveGymPicks(
  gymUuid: string,
  { onSaved }: { onSaved?: (savedPicks: GymPickForEditor[]) => void } = {},
) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const errorCopy = useGymPicksErrorCopy();
  const queryKey = gymPicksEditorQueryKey(gymUuid);
  const mutationKey = ['setGymPicks', gymUuid] as const;
  return useMutation<GymPickForEditor[], unknown, GymPickForEditor[], SaveContext>({
    mutationKey,
    scope: { id: `setGymPicks:${gymUuid}` },
    mutationFn: async (picks) => {
      const response = await getHttpClient().request<SetGymPicksMutationResponse, SetGymPicksMutationVariables>(
        SET_GYM_PICKS,
        { input: { gymUuid, picks: toSetGymPicksInput(picks) } },
      );
      return response.setGymPicks;
    },
    onMutate: async (picks) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<GymPickForEditor[]>(queryKey);
      queryClient.setQueryData(queryKey, picks);
      return { previous };
    },
    onError: (error, _picks, context) => {
      // A save waiting behind this one already carries this edit in its whole
      // list, so that save decides what sticks; putting this list back now would
      // only flash away edits that are still on their way.
      if (queryClient.isMutating({ mutationKey }) > 1) {
        return;
      }
      // The last save failed. Its `previous` can itself be an edit that never
      // saved (an earlier save in the queue failed too), so show it for now and
      // re-read what the server holds.
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous);
      }
      void queryClient.invalidateQueries({ queryKey });
      showToast(errorCopy(error), 'error');
    },
    onSuccess: (savedPicks) => {
      onSaved?.(savedPicks);
      // This save still counts as running here, so 1 means nothing waits behind it.
      if (queryClient.isMutating({ mutationKey }) <= 1) {
        queryClient.setQueryData(queryKey, savedPicks);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: gymPageGymPicksKey(gymUuid) });
    },
  });
}

/** Public lists staff can pick for one board, 20 a page, newest first, matching `search` when set. */
export function useGymPickOptions(gymUuid: string, boardUuid: string | null, search: string) {
  const query = useInfiniteQuery({
    queryKey: ['gymPickOptions', gymUuid, boardUuid, search],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      if (!boardUuid) {
        throw new Error('Gym pick options need a board.');
      }
      const variables: GymPickOptionsQueryVariables = {
        input: { gymUuid, boardUuid, search: search || null, cursor: pageParam },
      };
      const response = await getHttpClient().request<GymPickOptionsQueryResponse, GymPickOptionsQueryVariables>(
        GYM_PICK_OPTIONS,
        variables,
      );
      return response.gymPickOptions;
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: boardUuid !== null,
  });
  const { data } = query;
  const options = useMemo<GymPickOptionForEditor[]>(() => data?.pages.flatMap((page) => page.options) ?? [], [data]);
  return { query, options };
}
