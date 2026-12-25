import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Changes the pages of a list that are on screen, once the server has saved what was done.
 *
 * A page or a reload that is on its way was asked for before that. It is put together with the pages as they
 * were then, so it would bring back what is changed here. That is why it is asked for again.
 */
export function changePages<Page>(
  client: Pick<QueryClient, 'getQueryCache' | 'setQueriesData'>,
  queryKey: QueryKey,
  change: (page: Page, index: number) => Page,
): void {
  client.setQueriesData<InfiniteData<Page>>(
    { queryKey },
    (loaded) => loaded && { ...loaded, pages: loaded.pages.map(change) },
  );
  for (const query of client.getQueryCache().findAll({ queryKey, type: 'active' })) {
    const { fetchStatus, fetchMeta } = query.state;
    if (fetchStatus !== 'idle') {
      // `meta` says which of the two it was. When it fails, the list itself says so.
      query.fetch(undefined, { cancelRefetch: true, meta: fetchMeta ?? undefined }).catch(() => {});
    }
  }
}
