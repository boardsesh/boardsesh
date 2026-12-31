import type { UserBoard } from '@boardsesh/shared-schema';
import type { QueryClient } from '@tanstack/react-query';
import { getConnectivitySnapshot } from '../connectivity/connectivity-store';
import { ACTIVE_BOARD_QUERY_KEY } from '../graphql/query-keys';
import { activeSprayWallUuid } from './active-spray-wall';
import { sprayPrivacyGeneration } from './spray-privacy-generation';
import {
  getSprayWallLoadState,
  refreshSprayWall,
  sprayWallLoaderGeneration,
  sprayWallRemovalGeneration,
  sprayWallViewerGeneration,
  subscribeToSprayWalls,
} from './spray-wall-registry';

function requestScope(queryClient: QueryClient, layoutId: number) {
  return {
    viewer: sprayWallViewerGeneration(),
    removal: sprayWallRemovalGeneration(layoutId),
    privacy: sprayPrivacyGeneration(layoutId),
    loader: sprayWallLoaderGeneration(),
    scoped: !!activeSprayWallUuid(queryClient.getQueryData<UserBoard>(ACTIVE_BOARD_QUERY_KEY), layoutId),
  };
}

/** Remember only this loader's requests, for reconnect and late active-board hydration. */
export function trackSprayWallRequests(queryClient: QueryClient) {
  const requests = new Map<number, ReturnType<typeof requestScope>>();
  function prune() {
    for (const [layoutId, scope] of requests) {
      if (
        scope.viewer !== sprayWallViewerGeneration() ||
        scope.removal !== sprayWallRemovalGeneration(layoutId) ||
        scope.privacy !== sprayPrivacyGeneration(layoutId) ||
        scope.loader !== sprayWallLoaderGeneration()
      ) {
        requests.delete(layoutId);
      }
    }
  }

  // Either event can arrive first. Wait for the unscoped load to release
  // its slot, then bypass its cooldown once. The new request records the
  // UUID scope immediately, so denial and angle changes cannot loop.
  function retryDiscovery() {
    prune();
    const board = queryClient.getQueryData<UserBoard>(ACTIVE_BOARD_QUERY_KEY);
    if (
      board &&
      requests.get(board.layoutId)?.scoped === false &&
      activeSprayWallUuid(board, board.layoutId) &&
      getSprayWallLoadState(board.layoutId) === 'unavailable' &&
      !getConnectivitySnapshot().effectiveOffline
    ) {
      refreshSprayWall(board.layoutId);
    }
  }

  const unsubscribeRegistry = subscribeToSprayWalls(retryDiscovery);
  const unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type === 'updated' &&
      event.action.type === 'success' &&
      event.query.queryKey[0] === ACTIVE_BOARD_QUERY_KEY[0]
    ) {
      retryDiscovery();
    }
  });

  return {
    record(layoutId: number) {
      requests.set(layoutId, requestScope(queryClient, layoutId));
    },
    reconnectLayouts() {
      prune();
      return requests.keys();
    },
    dispose() {
      unsubscribeCache();
      unsubscribeRegistry();
      requests.clear();
    },
  };
}
