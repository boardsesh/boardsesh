import { useState } from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { GymFinderMapScreen } from '../../src/components/gym-directory/GymFinderMapScreen';
import { useFeatureFlag } from '../../src/providers/feature-flags-provider';

/**
 * The gym map on the root stack (Home's Gyms near you, Gyms you run): a
 * full-screen map with one draggable panel over it. The board picker's copy,
 * `app/boards/gyms.tsx`, draws the same finder (`useGymFinder`) as a map card
 * over the list, because a draggable panel inside the picker's sheet would be a
 * sheet on a sheet (docs/mobile/mobile-sheets-vs-routes.md). Each route file
 * names its own shell, so the shell never changes while it is mounted.
 *
 * With `gym-finder-v2` on it hands over to the new map (`app/gym-map/`, #8961),
 * with the same params. Read once on arrival, so a flag that resolves late
 * never swaps the screen under the climber.
 */
export default function GymDiscovery() {
  const mapV2 = useFeatureFlag('gym-finder-v2') === true;
  const [openV2] = useState(mapV2);
  const params = useLocalSearchParams<{ returnTo?: string; source?: string; from?: string }>();
  if (openV2) {
    return <Redirect href={{ pathname: '/gym-map', params }} />;
  }
  return <GymFinderMapScreen />;
}
