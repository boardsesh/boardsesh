import { useState } from 'react';
import { Redirect } from 'expo-router';
import { GymMapScreen } from '../../src/components/gym-map/GymMapScreen';
import { useGymFinderV2 } from '../../src/lib/gym-map/use-gym-finder-v2';

/**
 * The full-screen gym map behind `gym-finder-v2` (`app/gyms/index.tsx`
 * redirects here). With the flag off, or on a platform it doesn't serve yet,
 * a link here opens the old finder. Read once on arrival, so a flag that
 * changes later never swaps the screen under the climber.
 */
export default function GymMapRoute() {
  const mapV2 = useGymFinderV2();
  const [openV2] = useState(mapV2);
  if (!openV2) {
    return <Redirect href="/gyms" />;
  }
  return <GymMapScreen />;
}
