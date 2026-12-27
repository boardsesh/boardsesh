import { useCallback, useRef } from 'react';

/** `vi.mock('…/use-end-reached-while-focused')`: the suite's screen is always focused. Stable, like the real one. */
export function useEndReachedWhileFocused(loadNextPage: () => void): () => void {
  const latestLoadNextPage = useRef(loadNextPage);
  latestLoadNextPage.current = loadNextPage;
  return useCallback(() => latestLoadNextPage.current(), []);
}
