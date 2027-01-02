import { useLocalSearchParams } from 'expo-router';
import { GymBeaconsScreen } from '../../src/components/gym-beacons/GymBeaconsScreen';

/** Where a gym's staff register its beacons and other Bluetooth devices. `gymUuid` names the gym. */
export default function GymBeaconsRoute() {
  const { gymUuid } = useLocalSearchParams<{ gymUuid?: string }>();
  return <GymBeaconsScreen gymUuid={gymUuid ?? ''} />;
}
