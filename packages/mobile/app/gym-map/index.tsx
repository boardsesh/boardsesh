import { Redirect } from 'expo-router';
import { GymMapScreen } from '../../src/components/gym-map/GymMapScreen';
import { useFullScreenGymMap } from '../../src/lib/gym-map/use-full-screen-gym-map';

/**
 * The full-screen gym map (`app/gyms/index.tsx` redirects here). On a platform
 * it doesn't serve yet (Android, Expo web), a link here opens the old finder.
 */
export default function GymMapRoute() {
  const fullScreenMap = useFullScreenGymMap();
  if (!fullScreenMap) {
    return <Redirect href="/gyms" />;
  }
  return <GymMapScreen />;
}
