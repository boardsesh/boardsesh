import { useCallback, useMemo } from 'react';
import { BOARDSESH_BEACON_NAMESPACE } from '@boardsesh/gym-beacons';
import type { DiscoveredDevice } from '../../lib/ble/types';
import type { HeardDevice } from '../../lib/gym-beacons/heard-devices';
import { useSteadyScanOrder } from '../ble/use-steady-scan-order';

/** Somebody gave it one of our IDs, most likely the person looking for it now. */
const isOurs = ({ identity }: HeardDevice) => identity.startsWith(BOARDSESH_BEACON_NAMESPACE);

/**
 * The devices in the order they are drawn: closest first to begin with, then still, so a row stays under the finger.
 * A beacon sends so rarely that it can turn up after that. Then it still goes to the top when the phone is next to it,
 * once, or it would be below every phone and speaker in the gym.
 */
export function useHeardOrder(heard: readonly HeardDevice[]): HeardDevice[] {
  const byKey = useMemo(() => new Map(heard.map((device) => [device.key, device])), [heard]);
  // No name: the board picker's order reads a board's serial from it, and a device here is its key.
  const sorted = useMemo(() => heard.map(({ key, rssi }): DiscoveredDevice => ({ deviceId: key, rssi })), [heard]);
  const goesFirst = useCallback(
    ({ deviceId }: DiscoveredDevice) => {
      const device = byKey.get(deviceId);
      return device !== undefined && (device.wasClose || isOurs(device));
    },
    [byKey],
  );
  const order = useSteadyScanOrder(sorted, true, goesFirst);
  return useMemo(() => order.flatMap(({ deviceId }) => byKey.get(deviceId) ?? []), [byKey, order]);
}
