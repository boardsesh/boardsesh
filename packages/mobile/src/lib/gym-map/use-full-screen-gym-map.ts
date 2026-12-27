import { useCallback } from 'react';
import { Platform } from 'react-native';

/**
 * The full-screen gym map (#8961) is iOS only for now: Android's map markers
 * in expo-maps take an image but no colour, so its pins would all be default
 * red. Android and Expo web keep the old finder (`app/gyms/index.tsx`) until
 * coloured marker images are checked on a Pixel.
 */
export function fullScreenGymMapAvailable(platform: string): boolean {
  return platform === 'ios';
}

/** Whether this device opens the full-screen gym map. */
export function useFullScreenGymMap(): boolean {
  return fullScreenGymMapAvailable(Platform.OS);
}

type GymFinderRouter = { push: (href: '/gym-map' | '/gyms') => void };

/**
 * Home's Find a gym and My gyms: straight to the full-screen map where it is
 * available, so no `/gyms` card flashes before the redirect. `/gyms` keeps the
 * redirect for links that still name it.
 */
export function useOpenGymFinder(router: GymFinderRouter): () => void {
  const fullScreenMap = useFullScreenGymMap();
  return useCallback(() => router.push(fullScreenMap ? '/gym-map' : '/gyms'), [router, fullScreenMap]);
}
