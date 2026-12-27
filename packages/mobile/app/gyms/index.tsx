import { Redirect, useLocalSearchParams } from 'expo-router';
import { GymFinderMapScreen } from '../../src/components/gym-directory/GymFinderMapScreen';
import { useFullScreenGymMap } from '../../src/lib/gym-map/use-full-screen-gym-map';

/**
 * The gym map on the root stack (Home's Gyms near you, Gyms you run): a
 * full-screen map with one draggable panel over it. The board picker's copy,
 * `app/boards/gyms.tsx`, draws the same finder (`useGymFinder`) as a map card
 * over the list, because a draggable panel inside the picker's sheet would be a
 * sheet on a sheet (docs/mobile/mobile-sheets-vs-routes.md). Each route file
 * names its own shell, so the shell never changes while it is mounted.
 *
 * On iOS it hands over to the full-screen map (`app/gym-map/`, #8961), with
 * the same params. Android and Expo web keep this finder for now
 * (`use-full-screen-gym-map.ts`).
 */
export default function GymDiscovery() {
  const fullScreenMap = useFullScreenGymMap();
  const params = useLocalSearchParams<{ returnTo?: string; source?: string; from?: string }>();
  if (fullScreenMap) {
    return <Redirect href={{ pathname: '/gym-map', params }} />;
  }
  return <GymFinderMapScreen />;
}
