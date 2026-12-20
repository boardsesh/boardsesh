import { useQuery } from '@tanstack/react-query';
import { GraphQLClient } from 'graphql-request';
import {
  SIMILAR_CLIMBS_QUERY,
  type SimilarClimbsResponse,
  type SimilarClimbsVariables,
} from '@boardsesh/graphql/operations';
import { SUPPORTED_BOARDS, type Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../../providers/drawer-host-provider';
import { useIsOffline } from '../../../hooks/use-is-offline';
import { useCatalogDownloadState } from '../../offline/use-catalog-query-source';
import { getGraphQLHttpUrl } from '../client';
import { offlineAwareRequest } from '../offline-request';
import { createGraphQLRequestGate, INTERACTIVE_GRAPHQL_REQUEST_TIMEOUT_MS } from '../request-gate';
import { isInteractiveRequestDeadlineEnabled } from '../request-timeout';

// An authenticated admin runs a live catalogue scan. Like public climb pages,
// ask anonymously so even an admin gets only the nightly public index. Keep
// the app's backend availability checks, diagnostics and request deadline.
const publicFetch = createGraphQLRequestGate({
  fetch: (url, options) => fetch(url, { ...options, credentials: 'omit' }),
});

function readPublicNeighbors(variables: SimilarClimbsVariables, signal: AbortSignal) {
  const client = new GraphQLClient(getGraphQLHttpUrl(), {
    fetch: (url, options) =>
      publicFetch(url, options, isInteractiveRequestDeadlineEnabled() ? INTERACTIVE_GRAPHQL_REQUEST_TIMEOUT_MS : null),
  });
  return client.request<SimilarClimbsResponse>({ document: SIMILAR_CLIMBS_QUERY, variables, signal });
}

function canCompareHolds(climb: Climb, board: BoardConfig): boolean {
  return (
    !!climb.uuid &&
    !!climb.frames &&
    !climb.is_draft &&
    !climb.is_hidden &&
    !climb.localWritePending &&
    (climb.framesCount ?? 1) === 1 &&
    climb.boardType === board.boardName &&
    climb.layoutId === board.layoutId &&
    board.boardName !== 'spray' &&
    SUPPORTED_BOARDS.some((name) => name === board.boardName) &&
    // Woods reuses placement IDs for different holds on each size.
    (board.boardName !== 'woods' || !!climb.compatibleSizeIds?.includes(board.sizeId))
  );
}

export function useSharedClimbSuggestions(climb: Climb, activeBoard: BoardConfig) {
  const { boardName, layoutId, sizeId, angle } = activeBoard;
  const { isLocal, downloadedLoading } = useCatalogDownloadState(activeBoard);
  const offline = useIsOffline();
  const enabled = canCompareHolds(climb, activeBoard) && !downloadedLoading && (isLocal || !offline);
  const query = useQuery({
    queryKey: [
      'similarClimbs',
      'shared',
      boardName,
      layoutId,
      sizeId,
      angle,
      climb.uuid,
      isLocal ? 'local' : 'public',
      // Failed query keys are reported to diagnostics. Keep raw frames off them.
      climb.holdsRevisionNumber ?? climb.revisionNumber ?? climb.updated_at ?? null,
    ],
    queryFn: async ({ signal }) => {
      const scope = { boardType: boardName, layoutId, sizeId, angle };
      // The shared climb may be absent from this smaller wall's download.
      // Only the device sees the frames. The index accepts a saved UUID.
      const result = isLocal
        ? await offlineAwareRequest<SimilarClimbsResponse>(SIMILAR_CLIMBS_QUERY, {
            input: { ...scope, frames: climb.frames, excludeClimbUuid: climb.uuid, limit: 100 },
          })
        : await readPublicNeighbors({ input: { ...scope, climbUuid: climb.uuid, limit: 25 } }, signal);
      return result.similarClimbs;
    },
    enabled,
    networkMode: isLocal ? 'always' : 'online',
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  return enabled && query.isSuccess ? query.data : undefined;
}
