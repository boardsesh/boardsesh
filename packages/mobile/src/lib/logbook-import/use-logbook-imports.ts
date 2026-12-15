import { useCallback } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GET_LOGBOOK_ARRIVAL,
  GET_LOGBOOK_IMPORTS,
  MARK_LOGBOOK_ARRIVAL_SEEN,
  type GetLogbookArrivalQueryResponse,
  type GetLogbookArrivalQueryVariables,
  type GetLogbookImportsQueryResponse,
  type LogbookArrival,
  type LogbookImportStatus,
  type MarkLogbookArrivalSeenMutationResponse,
  type MarkLogbookArrivalSeenMutationVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { logbookImportsPollInterval } from './logbook-import-state';

/** One cache entry for every reader of the import list (the Home card, the import screens). */
export const LOGBOOK_IMPORTS_QUERY_KEY = ['logbookImports'] as const;
export const logbookArrivalQueryKey = (boardType: string) => ['logbookArrival', boardType] as const;

const IMPORTS_STALE_MS = 30_000;
// An arrival changes only when the replay is closed, and that write updates
// the cache itself, so a read lasts the session.
const ARRIVAL_STALE_MS = 10 * 60 * 1000;
const NO_IMPORTS: LogbookImportStatus[] = [];

export async function fetchLogbookImports(): Promise<LogbookImportStatus[]> {
  const data = await getHttpClient().request<GetLogbookImportsQueryResponse>(GET_LOGBOOK_IMPORTS);
  return data.logbookImports;
}

export async function fetchLogbookArrival(boardType: string): Promise<LogbookArrival | null> {
  const data = await getHttpClient().request<GetLogbookArrivalQueryResponse, GetLogbookArrivalQueryVariables>(
    GET_LOGBOOK_ARRIVAL,
    { boardType },
  );
  return data.logbookArrival;
}

/**
 * The climber's imports, one row per brand. Polls every 45 s while a copy is
 * queued or copying and the app is in the foreground, and not at all
 * otherwise: `refetchIntervalInBackground` is off and `focusManager` follows
 * AppState (`providers/query-provider.tsx`). `enabled` is the flag and a
 * signed-in climber, so nothing is asked while the feature is off.
 */
export function useLogbookImports({ enabled }: { enabled: boolean }) {
  const query = useQuery({
    queryKey: LOGBOOK_IMPORTS_QUERY_KEY,
    queryFn: fetchLogbookImports,
    enabled,
    staleTime: IMPORTS_STALE_MS,
    refetchInterval: (current) => logbookImportsPollInterval(current.state.data),
    refetchIntervalInBackground: false,
    retry: 1,
  });
  return { ...query, rows: query.data ?? NO_IMPORTS };
}

function arrivalQueryOptions(boardType: string, enabled: boolean) {
  return {
    queryKey: logbookArrivalQueryKey(boardType),
    queryFn: () => fetchLogbookArrival(boardType),
    enabled: enabled && boardType.length > 0,
    staleTime: ARRIVAL_STALE_MS,
    retry: 1,
  };
}

/** One brand's arrival, for the replay. */
export function useLogbookArrival(boardType: string, { enabled }: { enabled: boolean }) {
  return useQuery(arrivalQueryOptions(boardType, enabled));
}

export type LogbookArrivals = {
  /** Keyed by brand: `undefined` while one loads (or failed), `null` when the server has none. */
  arrivals: ReadonlyMap<string, LogbookArrival | null | undefined>;
  /** A first read is in flight. A paused (offline) or failed read is not. */
  loading: boolean;
};

/**
 * Several brands' arrivals at once. Only the Home card's candidates are asked
 * for, usually one.
 */
export function useLogbookArrivals(boardTypes: readonly string[], { enabled }: { enabled: boolean }): LogbookArrivals {
  // Stable while the brands are, so react-query hands back the same answer until a read changes.
  const combine = useCallback(
    (results: readonly { data: LogbookArrival | null | undefined; isLoading: boolean }[]) => ({
      arrivals: new Map(boardTypes.map((boardType, index) => [boardType, results[index]?.data])),
      loading: results.some((result) => result.isLoading),
    }),
    [boardTypes],
  );
  return useQueries({
    queries: boardTypes.map((boardType) => arrivalQueryOptions(boardType, enabled)),
    combine,
  });
}

/**
 * Records that the climber closed the replay. The cached arrival takes
 * `seenAt` at once, so the Home card goes as the sheet closes, before the
 * server answers; a failed write puts it back on the next read.
 */
export function useMarkLogbookArrivalSeen(): (boardType: string) => void {
  const queryClient = useQueryClient();
  const { mutate } = useMutation({
    mutationFn: async (boardType: string) =>
      getHttpClient().request<MarkLogbookArrivalSeenMutationResponse, MarkLogbookArrivalSeenMutationVariables>(
        MARK_LOGBOOK_ARRIVAL_SEEN,
        { boardType },
      ),
    onMutate: async (boardType) => {
      // A read already in flight (a focus refetch, a poll) would land after
      // this write and put the card back for a moment.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: logbookArrivalQueryKey(boardType) }),
        queryClient.cancelQueries({ queryKey: LOGBOOK_IMPORTS_QUERY_KEY }),
      ]);
      const seenAt = new Date().toISOString();
      queryClient.setQueryData<LogbookArrival | null>(logbookArrivalQueryKey(boardType), (current) =>
        current ? { ...current, seenAt: current.seenAt ?? seenAt } : current,
      );
      queryClient.setQueryData<LogbookImportStatus[]>(LOGBOOK_IMPORTS_QUERY_KEY, (rows) =>
        rows?.map((row) =>
          row.boardType === boardType ? { ...row, arrivalSeenAt: row.arrivalSeenAt ?? seenAt } : row,
        ),
      );
    },
    // Either way, read both again: a read cancelled above is asked afresh, and
    // a failed write gets the server's answer, so the card comes back.
    onSettled: (_data, _error, boardType) => {
      void queryClient.invalidateQueries({ queryKey: logbookArrivalQueryKey(boardType) });
      void queryClient.invalidateQueries({ queryKey: LOGBOOK_IMPORTS_QUERY_KEY });
    },
  });
  return useCallback((boardType: string) => mutate(boardType), [mutate]);
}
