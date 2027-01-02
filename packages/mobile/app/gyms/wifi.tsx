import { useLocalSearchParams } from 'expo-router';
import { GuestWifiFormScreen } from '../../src/components/gym-wifi/GuestWifiFormScreen';

/** Where a gym's staff share its guest Wi-Fi. `gymUuid` names the gym. Nothing about the network is in the link. */
export default function GymWifiRoute() {
  const { gymUuid } = useLocalSearchParams<{ gymUuid?: string }>();
  return <GuestWifiFormScreen gymUuid={gymUuid ?? ''} />;
}
