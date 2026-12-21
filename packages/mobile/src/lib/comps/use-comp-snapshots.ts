import { useCallback, useEffect, useMemo, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BOARD_COMP_SUBSCRIPTION,
  COMP_LIVE_SUBSCRIPTION,
  GET_BOARD_COMP,
  type CompLiveSnapshot,
  type GetBoardCompQueryResponse,
  type GetBoardCompQueryVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { boardCompQueryKey, compLiveQueryKey } from './comp-query-keys';
import { EMPTY_COMP_SNAPSHOT_ENTRY, mergeSnapshotEntry, type CompSnapshotEntry } from './comp-live-snapshot';
import { openCompSnapshotStream } from './comp-snapshot-stream';

/**
 * Reads `boardComp` once and folds it into what the cache holds when the answer
 * lands, so an answer that arrives after a newer stream snapshot never rolls it
 * back. A null answer clears the entry only if the stream wrote nothing while
 * the request was out: anything the stream sent meanwhile is newer.
 */
export async function fetchBoardComp(
  boardUuid: string,
  readCurrent: () => CompSnapshotEntry | undefined,
): Promise<CompSnapshotEntry> {
  const variables: GetBoardCompQueryVariables = { boardUuid };
  const before = readCurrent();
  const response = await getHttpClient().request<GetBoardCompQueryResponse>(GET_BOARD_COMP, variables);
  const current = readCurrent();
  if (!response.boardComp) {
    return current && current !== before ? current : EMPTY_COMP_SNAPSHOT_ENTRY;
  }
  return mergeSnapshotEntry(current, response.boardComp, Date.now());
}

function useSnapshotResult(entry: CompSnapshotEntry | undefined) {
  const { snapshot, serverClockOffsetMs } = entry ?? EMPTY_COMP_SNAPSHOT_ENTRY;
  const serverNow = useCallback(() => Date.now() + serverClockOffsetMs, [serverClockOffsetMs]);
  return useMemo(() => ({ snapshot, serverClockOffsetMs, serverNow }), [snapshot, serverClockOffsetMs, serverNow]);
}

/**
 * The comp on one board, kept live: the first answer comes from the
 * `boardComp` query (cached, so a revisit paints at once), then the public
 * `boardComp` stream keeps it current. `snapshot` is null when the board has no
 * comp the caller may read. `serverNow()` reads the server's clock, for
 * countdowns. `fresh` is true once this hook's own stream has answered since it
 * last (re)subscribed: a cached copy (another screen's, or this stream's from
 * before a dropped socket) is not. Pass `enabled: false` while the `gym-comps`
 * flag is off.
 */
export function useBoardComp(boardUuid: string | null | undefined, options: { enabled: boolean }) {
  const queryClient = useQueryClient();
  const enabled = options.enabled && Boolean(boardUuid);
  const query = useQuery({
    queryKey: boardCompQueryKey(boardUuid),
    queryFn: () =>
      fetchBoardComp(boardUuid as string, () =>
        queryClient.getQueryData<CompSnapshotEntry>(boardCompQueryKey(boardUuid)),
      ),
    enabled,
  });
  // The stream run that has heard from the server since it (re)subscribed.
  // Each run has its own token, cleared when the run ends, so a token can only
  // ever be the current run's.
  const [freshRun, setFreshRun] = useState<object | null>(null);

  useEffect(() => {
    if (!enabled || !boardUuid) {
      return;
    }
    const key = boardCompQueryKey(boardUuid);
    const run = {};
    const clearRun = () => setFreshRun((current) => (current === run ? null : current));
    const closeStream = openCompSnapshotStream({
      query: BOARD_COMP_SUBSCRIPTION,
      variables: { boardUuid },
      field: 'boardComp',
      onSnapshot: (snapshot, receivedAtMs) => {
        queryClient.setQueryData<CompSnapshotEntry>(key, (current) =>
          mergeSnapshotEntry(current, snapshot, receivedAtMs),
        );
        setFreshRun(run);
      },
      onGone: () => {
        queryClient.setQueryData<CompSnapshotEntry>(key, EMPTY_COMP_SNAPSHOT_ENTRY);
        setFreshRun(run);
      },
      onStale: clearRun,
    });
    return () => {
      closeStream();
      clearRun();
    };
  }, [boardUuid, enabled, queryClient]);

  const result = useSnapshotResult(query.data);
  const fresh = enabled && freshRun !== null;
  return useMemo(
    () => ({ ...result, isLoading: query.isLoading, error: query.error, fresh }),
    [result, query.isLoading, query.error, fresh],
  );
}

/**
 * The staff stream for one comp (`compLive`): every name, hosts and judges
 * only. There is no query; the stream sends the current snapshot as soon as it
 * opens. `applySnapshot` folds in a snapshot from elsewhere, such as a control
 * move's answer, keeping whichever is newer. `isWaiting` is true until the
 * first snapshot or until the server says there is nothing to show.
 */
export function useCompLive(compUuid: string | null | undefined, options: { enabled: boolean }) {
  const queryClient = useQueryClient();
  const enabled = options.enabled && Boolean(compUuid);
  const query = useQuery<CompSnapshotEntry>({ queryKey: compLiveQueryKey(compUuid), queryFn: skipToken });

  useEffect(() => {
    if (!enabled || !compUuid) {
      return;
    }
    const key = compLiveQueryKey(compUuid);
    return openCompSnapshotStream({
      query: COMP_LIVE_SUBSCRIPTION,
      variables: { compUuid },
      field: 'compLive',
      onSnapshot: (snapshot, receivedAtMs) =>
        queryClient.setQueryData<CompSnapshotEntry>(key, (current) =>
          mergeSnapshotEntry(current, snapshot, receivedAtMs),
        ),
      onGone: () => queryClient.setQueryData<CompSnapshotEntry>(key, EMPTY_COMP_SNAPSHOT_ENTRY),
    });
  }, [compUuid, enabled, queryClient]);

  const applySnapshot = useCallback(
    (snapshot: CompLiveSnapshot, receivedAtMs: number = Date.now()) => {
      if (!compUuid) {
        return;
      }
      queryClient.setQueryData<CompSnapshotEntry>(compLiveQueryKey(compUuid), (current) =>
        mergeSnapshotEntry(current, snapshot, receivedAtMs),
      );
    },
    [compUuid, queryClient],
  );

  const result = useSnapshotResult(query.data);
  return useMemo(
    () => ({ ...result, applySnapshot, isWaiting: enabled && query.data === undefined }),
    [result, applySnapshot, enabled, query.data],
  );
}
