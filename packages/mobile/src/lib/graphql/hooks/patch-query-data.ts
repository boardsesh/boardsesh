import { notifyManager, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';

/** Returns the very object it was given when there is nothing to change in it. */
export type QueryDataPatch = (cached: unknown) => unknown;

/**
 * Writes into one query and nothing else about it. A plain `setQueryData` also
 * says "this was read just now", which would keep an old answer on screen for
 * another stale time and forget that the query was marked for a refetch.
 */
function writeInPlace(queryClient: QueryClient, query: Query, patch: QueryDataPatch): void {
  const { data, dataUpdatedAt, isInvalidated } = query.state;
  if (data === undefined) {
    return;
  }
  const patched = patch(data);
  if (Object.is(patched, data)) {
    return;
  }
  notifyManager.batch(() => {
    queryClient.setQueryData(query.queryKey, patched, { updatedAt: dataUpdatedAt });
    if (isInvalidated) {
      query.invalidate();
    }
  });
}

/**
 * Applies the patch again to the answer of a request already on its way: the
 * server may have read it before the change. An infinite query that is loading a
 * page also puts back the pages it held when that request started. The write
 * lands in the same batch as the answer, so the old numbers are never drawn.
 */
function patchWhenSettled(queryClient: QueryClient, query: Query, patch: QueryDataPatch): void {
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.query !== query) {
      return;
    }
    if (event.type === 'removed') {
      unsubscribe();
      return;
    }
    if (event.type !== 'updated') {
      return;
    }
    const { action } = event;
    if (action.type === 'success' && !action.manual) {
      unsubscribe();
      writeInPlace(queryClient, query, patch);
      return;
    }
    // It failed, or was called off: nothing is coming.
    if ((action.type === 'error' || action.type === 'setState') && query.state.fetchStatus === 'idle') {
      unsubscribe();
    }
  });
}

/**
 * Writes a change this phone just made into every query under `queryKey` that
 * holds what changed, now and in the answers still on their way. It never sends
 * or cancels a request.
 */
export function patchQueries(queryClient: QueryClient, queryKey: QueryKey, patch: QueryDataPatch): void {
  for (const query of queryClient.getQueryCache().findAll({ queryKey })) {
    writeInPlace(queryClient, query, patch);
    if (query.state.fetchStatus === 'fetching') {
      patchWhenSettled(queryClient, query, patch);
    }
  }
}
