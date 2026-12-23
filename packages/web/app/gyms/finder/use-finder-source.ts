'use client';

import { useCallback, useMemo } from 'react';
import type { BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import { mergeOwnGyms, type DecodedGymSnapshot, type FinderStateInput } from '@boardsesh/gym-finder';
import type { MapView } from './finder-map';
import { useFinderFallback } from './use-finder-fallback';
import type { SnapshotState } from './use-gym-snapshot';
import { useOwnGyms } from './use-own-gyms';

export type FinderSource = {
  /** Every gym the finder can show: the snapshot, else the fallback read, with your own gyms laid over. */
  gyms: DecodedGymSnapshot | null;
  status: FinderStateInput['snapshotStatus'];
  /** When the snapshot on screen was built; null for the fallback, which is a live read. */
  cachedAt: string | null;
  /** The fallback read's total, for "Showing the 50 closest of {{total}}". */
  fallbackTotal: number | undefined;
  /** The fallback is on, but the map is zoomed out too far to read around its centre. */
  fallbackZoomedOut: boolean;
  retry: () => void;
};

/**
 * Where the finder's gyms come from (verdict §2.2): the cached snapshot; when
 * it fails with nothing in hand, the capped `searchGyms` read around the map's
 * centre. A signed-in climber's own gyms go over either with `mergeOwnGyms`,
 * read after hydration so the shared HTML never holds them.
 */
export function useFinderSource({
  snapshot,
  view,
  online,
  visibilityFlags,
}: {
  /** `useGymSnapshot()`, read before the camera, which opens on the snapshot's gyms. */
  snapshot: SnapshotState & { retry: () => void };
  view: MapView | null;
  online: boolean;
  visibilityFlags: BoardVisibilityFlags;
}): FinderSource {
  const ownGyms = useOwnGyms();
  const fallbackActive = snapshot.status === 'error' && snapshot.snapshot === null;
  const fallback = useFinderFallback({ active: fallbackActive, view, online, visibilityFlags });

  const base = snapshot.snapshot ?? fallback.gyms;
  const gyms = useMemo(() => (base ? mergeOwnGyms(base, ownGyms) : null), [base, ownGyms]);

  let status: FinderSource['status'];
  if (snapshot.snapshot) {
    status = snapshot.status;
  } else if (!fallbackActive) {
    status = 'loading';
  } else if (fallback.gyms || (fallback.zoomedOut && online)) {
    // Zoomed out with nothing read yet is "zoom in" only online; offline reads as offline.
    status = 'fallback';
  } else {
    status = fallback.failed ? 'error' : 'loading';
  }

  const { retry: retrySnapshot } = snapshot;
  const { retry: retryFallback } = fallback;
  const retry = useCallback(() => {
    // The fallback stands in only while the snapshot is missing: try both.
    retrySnapshot();
    if (fallbackActive) {
      retryFallback();
    }
  }, [retrySnapshot, retryFallback, fallbackActive]);

  return {
    gyms,
    status,
    cachedAt: snapshot.snapshot?.generatedAt ?? null,
    fallbackTotal: fallback.total,
    fallbackZoomedOut: fallback.zoomedOut,
    retry,
  };
}
