'use client';

import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import {
  SEARCH_GYMS_DIRECTORY,
  type SearchGymsDirectoryQueryResponse,
  type SearchGymsDirectoryQueryVariables,
} from '@boardsesh/graphql/operations';
import {
  ZOOMED_OUT_BELOW_ZOOM,
  haversineMeters,
  roundCoordinate,
  type DecodedGymSnapshot,
  type LatLng,
} from '@boardsesh/gym-finder';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { fallbackSnapshot } from './fallback-gyms';
import type { MapView } from './finder-map';

/** The backend's page cap for `searchGyms`: "Showing the 50 closest of N". */
export const FALLBACK_LIMIT = 50;
/** The app's radius for the same read. */
export const FALLBACK_RADIUS_KM = 50;
/** A pan shorter than this keeps the last read: its 50 km circle still covers the view's centre. */
export const FALLBACK_REREAD_METERS = 20_000;

export type FinderFallback = {
  /** The read as snapshot-shaped gyms, or null before the first answer. */
  gyms: DecodedGymSnapshot | null;
  /** Gyms within the radius when the 50 left some out, for "Showing the 50 closest of {{total}}". */
  total: number | undefined;
  failed: boolean;
  /**
   * On, but the view reaches past the circle the read covers (or the map is
   * too far out to read at all), so counts and "no gyms here" would describe
   * the circle, not the view: the list asks you to zoom in.
   */
  zoomedOut: boolean;
  retry: () => void;
};

/** Every corner of the view lies inside the read's circle, so what it found is the whole view. */
export function viewInsideRead(view: MapView, centre: LatLng): boolean {
  const { north, south, east, west } = view.bounds;
  const corners: LatLng[] = [
    { lat: north, lng: west },
    { lat: north, lng: east },
    { lat: south, lng: west },
    { lat: south, lng: east },
  ];
  return corners.every((corner) => haversineMeters(centre, corner) <= FALLBACK_RADIUS_KM * 1000);
}

/**
 * The capped `searchGyms` proximity read that stands in when the snapshot
 * can't be had (verdict §2.2): the 50 closest gyms within 50 km of the map's
 * settled centre, read again only after a pan of 20 km or more.
 *
 * Anonymous, on the directory-only selection (`SEARCH_GYMS_DIRECTORY`), so the
 * backend answers it with the batched directory projection and runs no per-gym
 * viewer reads. The centre is rounded to 3 dp (about 110 m) before it leaves
 * the browser, as the old near-me search did.
 */
export function useFinderFallback({
  active,
  view,
  online,
  visibilityFlags,
}: {
  active: boolean;
  view: MapView | null;
  online: boolean;
  visibilityFlags: BoardVisibilityFlags;
}): FinderFallback {
  const [readAt, setReadAt] = useState<LatLng | null>(null);

  useEffect(() => {
    if (!active || !view || view.zoom < ZOOMED_OUT_BELOW_ZOOM) {
      return;
    }
    const next = { lat: roundCoordinate(view.center.lat), lng: roundCoordinate(view.center.lng) };
    setReadAt((current) => (current && haversineMeters(current, next) < FALLBACK_REREAD_METERS ? current : next));
  }, [active, view]);

  const query = useQuery({
    queryKey: ['gymFinderFallback', readAt?.lat ?? null, readAt?.lng ?? null],
    queryFn: async ({ signal }) => {
      if (!readAt) {
        // Unreachable: `enabled` gates on it.
        throw new Error('gym finder fallback ran without a centre');
      }
      const client = createGraphQLHttpClient();
      const response = await client.request<SearchGymsDirectoryQueryResponse, SearchGymsDirectoryQueryVariables>({
        document: SEARCH_GYMS_DIRECTORY,
        variables: {
          input: {
            latitude: readAt.lat,
            longitude: readAt.lng,
            radiusKm: FALLBACK_RADIUS_KM,
            requireSlug: true,
            requireLocation: true,
            limit: FALLBACK_LIMIT,
            offset: 0,
          },
        },
        signal,
      });
      // The centre travels with the answer: a pan keeps showing the last read until the next lands.
      return { ...response.searchGyms, centre: readAt };
    },
    enabled: active && online && readAt !== null,
    staleTime: 5 * 60 * 1000,
    // Pins and rows stay while a pan reads the next area.
    placeholderData: keepPreviousData,
    retry: 1,
  });

  const { data, refetch } = query;
  const gyms = useMemo(() => (data ? fallbackSnapshot(data.gyms, visibilityFlags) : null), [data, visibilityFlags]);

  const zoomedOut =
    active &&
    view !== null &&
    (view.zoom < ZOOMED_OUT_BELOW_ZOOM || (data !== undefined && !viewInsideRead(view, data.centre)));
  // "Of N" only when the 50 left gyms out: 30 found and 30 shown is the whole circle.
  const cut = data !== undefined && data.totalCount > data.gyms.length;

  return {
    gyms: active ? gyms : null,
    total: active && cut ? data.totalCount : undefined,
    failed: active && query.isError && !data,
    zoomedOut,
    retry: () => void refetch(),
  };
}
