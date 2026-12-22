'use client';

import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import {
  SEARCH_GYMS_DIRECTORY,
  type GymDirectoryCard,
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
/** A pan shorter than this keeps a complete read: its 50 km circle still covers the view's centre. */
export const FALLBACK_REREAD_METERS = 20_000;
/** The shortest pan that reads again, however dense the gyms: a floor against a read per frame. */
export const FALLBACK_MIN_REREAD_METERS = 1_000;
/**
 * `searchGyms` orders by distance on the spheroid; the finder measures on a
 * sphere. Shaving 1% off a capped read's reach keeps the two from disagreeing
 * about a gym right at its edge.
 */
const SPHERE_MARGIN = 0.99;

export type FinderFallback = {
  /** The read as snapshot-shaped gyms, or null before the first answer. */
  gyms: DecodedGymSnapshot | null;
  /**
   * Gyms within the radius when the read stopped at its 50 before reaching the
   * view's edge, for "Showing the 50 closest of {{total}}". Undefined when the
   * read holds every gym in the view (all of the circle, or a view inside the
   * 50 it returned): its counts are then the view's own.
   */
  total: number | undefined;
  failed: boolean;
  /**
   * On, but the map is too far out to read at all, or the view reaches past the
   * 50 km circle a complete read covered, so counts and "no gyms here" would
   * describe the circle, not the view: the list asks you to zoom in.
   */
  zoomedOut: boolean;
  retry: () => void;
};

/**
 * How far from its centre a read holds every gym. A complete read covers its
 * 50 km circle. One cut at 50 rows covers only out to its farthest row, since
 * `searchGyms` returns the closest first: the 51st gym may sit just past it.
 */
export function readReachMeters(centre: LatLng, gyms: readonly GymDirectoryCard[], totalCount: number): number {
  if (totalCount <= gyms.length) {
    return FALLBACK_RADIUS_KM * 1000;
  }
  let farthest = 0;
  for (const gym of gyms) {
    if (typeof gym.latitude === 'number' && typeof gym.longitude === 'number') {
      farthest = Math.max(farthest, haversineMeters(centre, { lat: gym.latitude, lng: gym.longitude }));
    }
  }
  return farthest * SPHERE_MARGIN;
}

/** Every corner of the view lies within `reachMeters` of the read's centre, so what it found is the whole view. */
export function viewInsideRead(view: MapView, centre: LatLng, reachMeters: number): boolean {
  const { north, south, east, west } = view.bounds;
  const corners: LatLng[] = [
    { lat: north, lng: west },
    { lat: north, lng: east },
    { lat: south, lng: west },
    { lat: south, lng: east },
  ];
  return corners.every((corner) => haversineMeters(centre, corner) <= reachMeters);
}

/** One proximity read around `readAt`; its answer carries the centre and the reach it covers. */
function useFallbackRead({ active, online, readAt }: { active: boolean; online: boolean; readAt: LatLng | null }) {
  return useQuery({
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
      const { gyms, totalCount } = response.searchGyms;
      // The centre and reach travel with the answer: a pan keeps showing the last read until the next lands.
      return { ...response.searchGyms, centre: readAt, reachMeters: readReachMeters(readAt, gyms, totalCount) };
    },
    enabled: active && online && readAt !== null,
    staleTime: 5 * 60 * 1000,
    // Pins and rows stay while a pan reads the next area.
    placeholderData: keepPreviousData,
    retry: 1,
  });
}

/**
 * The capped `searchGyms` proximity read that stands in when the snapshot
 * can't be had (verdict §2.2): the 50 closest gyms within 50 km of the map's
 * settled centre. It reads again when the centre leaves what the last read
 * covered: 20 km for a complete read, and the farthest row's distance (at
 * least 1 km) for one cut at 50, where a short pan reaches unread gyms.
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
  const query = useFallbackRead({ active, online, readAt });
  const { data, refetch } = query;
  // The last read's reach sets the next pan's threshold, so a dense city reads again sooner.
  const rereadMeters = Math.min(
    FALLBACK_REREAD_METERS,
    Math.max(FALLBACK_MIN_REREAD_METERS, data?.reachMeters ?? FALLBACK_REREAD_METERS),
  );

  useEffect(() => {
    if (!active || !view || view.zoom < ZOOMED_OUT_BELOW_ZOOM) {
      return;
    }
    const next = { lat: roundCoordinate(view.center.lat), lng: roundCoordinate(view.center.lng) };
    setReadAt((current) => (current && haversineMeters(current, next) < rereadMeters ? current : next));
  }, [active, view, rereadMeters]);

  const gyms = useMemo(() => (data ? fallbackSnapshot(data.gyms, visibilityFlags) : null), [data, visibilityFlags]);

  const cut = data !== undefined && data.totalCount > data.gyms.length;
  const covered = data !== undefined && view !== null && viewInsideRead(view, data.centre, data.reachMeters);
  const zoomedOut =
    active && view !== null && (view.zoom < ZOOMED_OUT_BELOW_ZOOM || (data !== undefined && !cut && !covered));

  return {
    gyms: active ? gyms : null,
    // "Of N" only when the 50 stopped short of the view: 30 of 30, or a view inside the 50, is complete.
    total: active && cut && !covered ? data.totalCount : undefined,
    failed: active && query.isError && !data,
    zoomedOut,
    retry: () => void refetch(),
  };
}
