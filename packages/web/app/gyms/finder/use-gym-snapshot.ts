'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { GYM_SNAPSHOT_PATH, decodeGymSnapshot, type DecodedGymSnapshot } from '@boardsesh/gym-finder';
import { getBackendHttpUrl } from '@/app/lib/backend-url';

export type SnapshotState =
  | { status: 'loading'; snapshot: null }
  | { status: 'ready'; snapshot: DecodedGymSnapshot }
  | { status: 'error'; snapshot: DecodedGymSnapshot | null };

const subscribeOnline = (onChange: () => void) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};

/** `navigator.onLine`, true on the server. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

/**
 * Every pinned gym, as one file (`/gyms/map/v1.json`, about 300 KB gzipped).
 *
 * A plain GET the browser HTTP cache and the edge both keep (`max-age=300`,
 * `s-maxage=900`, an ETag), so a second visit is a revalidation, not a
 * download. Never part of the HTML: the page is edge-cached and the map is the
 * client's. A failed refresh keeps the gyms already on screen.
 */
export function useGymSnapshot(): SnapshotState & { retry: () => void } {
  const [state, setState] = useState<SnapshotState>({ status: 'loading', snapshot: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const origin = getBackendHttpUrl();
    if (!origin) {
      setState((previous) => ({ status: 'error', snapshot: previous.snapshot }));
      return;
    }
    const controller = new AbortController();
    void fetch(`${origin}${GYM_SNAPSHOT_PATH}`, { signal: controller.signal, credentials: 'omit' })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`gym snapshot ${response.status}`);
        }
        const decoded = decodeGymSnapshot(await response.json());
        if (!decoded.ok) {
          throw new Error(`gym snapshot ${decoded.reason}`);
        }
        setState({ status: 'ready', snapshot: decoded.snapshot });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState((previous) => ({ status: 'error', snapshot: previous.snapshot }));
        }
      });
    return () => controller.abort();
  }, [attempt]);

  const retry = useCallback(() => {
    setState((previous) => (previous.snapshot ? previous : { status: 'loading', snapshot: null }));
    setAttempt((count) => count + 1);
  }, []);

  return { ...state, retry };
}
