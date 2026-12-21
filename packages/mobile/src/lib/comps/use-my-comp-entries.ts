import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CLAIM_COMP_ENTRY,
  GET_MY_COMP_ENTRIES,
  GET_PUBLIC_COMP,
  JOIN_COMP,
  LEAVE_COMP,
  type ClaimCompEntryMutationResponse,
  type ClaimCompEntryMutationVariables,
  type Comp,
  type GetMyCompEntriesQueryResponse,
  type GetMyCompEntriesQueryVariables,
  type GetPublicCompQueryResponse,
  type GetPublicCompQueryVariables,
  type JoinCompInput,
  type JoinCompMutationResponse,
  type JoinCompMutationVariables,
  type LeaveCompMutationResponse,
  type LeaveCompMutationVariables,
  type MyCompEntry,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { myCompEntriesQueryKey, publicCompQueryKey } from './comp-query-keys';

const NO_ENTRIES: readonly MyCompEntry[] = Object.freeze([]);

export async function fetchMyCompEntries(compUuid: string): Promise<MyCompEntry[]> {
  const variables: GetMyCompEntriesQueryVariables = { compUuid };
  const response = await getHttpClient().request<GetMyCompEntriesQueryResponse>(GET_MY_COMP_ENTRIES, variables);
  return response.myCompEntries;
}

export async function fetchPublicComp(compUuid: string): Promise<Comp | null> {
  const variables: GetPublicCompQueryVariables = { compUuid };
  const response = await getHttpClient().request<GetPublicCompQueryResponse>(GET_PUBLIC_COMP, variables);
  return response.comp;
}

/**
 * A comp as everyone sees it, for a screen with no live snapshot of it (a comp
 * further off, or one whose board shows another comp). Null for a draft, a
 * comp the caller can't see, or with the server's flag off.
 */
export function usePublicComp(compUuid: string | null | undefined, options: { enabled: boolean }) {
  return useQuery({
    queryKey: publicCompQueryKey(compUuid),
    queryFn: () => fetchPublicComp(compUuid as string),
    enabled: options.enabled && Boolean(compUuid),
    staleTime: 60 * 1000,
  });
}

/** The signed-in climber's own entries in a comp. Pass `enabled: false` while signed out or the flag is off. */
export function useMyCompEntries(compUuid: string | null | undefined, options: { enabled: boolean }) {
  const query = useQuery({
    queryKey: myCompEntriesQueryKey(compUuid),
    queryFn: () => fetchMyCompEntries(compUuid as string),
    enabled: options.enabled && Boolean(compUuid),
  });
  const entries = query.data ?? NO_ENTRIES;
  return useMemo(
    () => ({ entries, isLoading: query.isLoading, refetch: query.refetch }),
    [entries, query.isLoading, query.refetch],
  );
}

function useEntryCacheWriter(compUuid: string) {
  const queryClient = useQueryClient();
  return useMemo(
    () => ({
      put: (entry: MyCompEntry) =>
        queryClient.setQueryData<MyCompEntry[]>(myCompEntriesQueryKey(compUuid), (current) => [
          ...(current ?? []).filter((existing) => existing.categoryUuid !== entry.categoryUuid),
          entry,
        ]),
      drop: (categoryUuid: string) =>
        queryClient.setQueryData<MyCompEntry[]>(myCompEntriesQueryKey(compUuid), (current) =>
          (current ?? []).filter((existing) => existing.categoryUuid !== categoryUuid),
        ),
      refresh: () => queryClient.invalidateQueries({ queryKey: myCompEntriesQueryKey(compUuid) }),
    }),
    [queryClient, compUuid],
  );
}

/** Joins a category as the signed-in climber. The answer goes straight into `useMyCompEntries`. */
export function useJoinComp(compUuid: string) {
  const cache = useEntryCacheWriter(compUuid);
  return useMutation({
    mutationFn: async (input: JoinCompInput) => {
      const variables: JoinCompMutationVariables = { input };
      const response = await getHttpClient().request<JoinCompMutationResponse>(JOIN_COMP, variables);
      return response.joinComp;
    },
    onSuccess: (entry) => cache.put(entry),
    // A CONFLICT may mean the entry is already there: read it back so the screen can tell.
    onError: () => cache.refresh(),
  });
}

/** Leaves a category before it starts. */
export function useLeaveComp(compUuid: string) {
  const cache = useEntryCacheWriter(compUuid);
  return useMutation({
    mutationFn: async (categoryUuid: string) => {
      const variables: LeaveCompMutationVariables = { categoryUuid };
      const response = await getHttpClient().request<LeaveCompMutationResponse>(LEAVE_COMP, variables);
      return { categoryUuid, left: response.leaveComp };
    },
    onSuccess: ({ categoryUuid }) => cache.drop(categoryUuid),
    onError: () => cache.refresh(),
  });
}

/** Claims the entry a claim code stands for. The comp is only known once the answer lands. */
export function useClaimCompEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (token: string) => {
      const variables: ClaimCompEntryMutationVariables = { token };
      const response = await getHttpClient().request<ClaimCompEntryMutationResponse>(CLAIM_COMP_ENTRY, variables);
      return response.claimCompEntry;
    },
    // Folds the entry into a list already read, and only then: written into an
    // empty cache, `[entry]` would pass for the whole list (fresh for minutes)
    // and hide the climber's other entries. Either way the list is read again.
    onSuccess: (entry) => {
      const key = myCompEntriesQueryKey(entry.compUuid);
      if (queryClient.getQueryData<MyCompEntry[]>(key) !== undefined) {
        queryClient.setQueryData<MyCompEntry[]>(key, (current) => [
          ...(current ?? []).filter((existing) => existing.categoryUuid !== entry.categoryUuid),
          entry,
        ]);
      }
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
