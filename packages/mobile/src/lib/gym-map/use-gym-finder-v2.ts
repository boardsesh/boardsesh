import { useCallback } from 'react';
import { Platform } from 'react-native';
import { useFeatureFlag } from '../../providers/feature-flags-provider';

/**
 * `gym-finder-v2` (#8961) is iOS only for now: Android's map markers in
 * expo-maps take an image but no colour, so its pins would all be default
 * red. Android and Expo web keep the old finder until coloured marker images
 * are checked on a Pixel.
 */
export function gymFinderV2Available(platform: string, flag: unknown): boolean {
  return platform === 'ios' && flag === true;
}

/** Whether this device opens the full-screen gym map. */
export function useGymFinderV2(): boolean {
  return gymFinderV2Available(Platform.OS, useFeatureFlag('gym-finder-v2'));
}

type GymFinderRouter = { push: (href: '/gym-map' | '/gyms') => void };

/**
 * Home's Find a gym and My gyms: straight to the full-screen map when it is
 * on, so no `/gyms` card flashes before the redirect. `/gyms` keeps the
 * redirect for links that still name it.
 */
export function useOpenGymFinder(router: GymFinderRouter): () => void {
  const mapV2 = useGymFinderV2();
  return useCallback(() => router.push(mapV2 ? '/gym-map' : '/gyms'), [router, mapV2]);
}
