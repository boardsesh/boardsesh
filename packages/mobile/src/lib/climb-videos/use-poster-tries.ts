import { useCallback, useEffect, useState } from 'react';
import { onPosterRetry } from './crew-posters';

/**
 * Which try at a still this is. One that did not load gets the next when Home, the connection or the app is back. One
 * that did load is never drawn again for it.
 */
export function usePosterTries(posterUrl: string | null) {
  const [tries, setTries] = useState<{ count: number; failedUrl: string | null }>({ count: 0, failedUrl: null });
  const isWaiting = posterUrl !== null && tries.failedUrl === posterUrl;
  useEffect(
    () =>
      isWaiting ? onPosterRetry(() => setTries(({ count }) => ({ count: count + 1, failedUrl: null }))) : undefined,
    [isWaiting],
  );
  const fail = useCallback(() => setTries(({ count }) => ({ count, failedUrl: posterUrl })), [posterUrl]);
  return { tryCount: tries.count, fail };
}
