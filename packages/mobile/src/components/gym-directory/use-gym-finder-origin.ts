// Where the climber is, as soon as the phone can say. A fresh fix can take a
// minute indoors, so the finder starts from the phone's last position and moves
// to the fix when it lands. Without a recent one, the map still opens.

import { useMemo } from 'react';
import { useLastKnownOrigin } from '../../lib/gym-map/use-last-known-origin';
import type { Coords, DeviceLocation } from '../../lib/use-device-location';

export type GymFinderOrigin = {
  /** The fix, or the phone's last position until one arrives. */
  coords: Coords | null;
  /** Location is allowed but nothing recent is known: open the map without waiting for the fix. */
  openWithoutFix: boolean;
};

export function useGymFinderOrigin({
  coords: fix,
  permission,
}: Pick<DeviceLocation, 'coords' | 'permission'>): GymFinderOrigin {
  const { origin, settled } = useLastKnownOrigin();
  // Location turned off while the finder is open takes the last position with it.
  const allowed = permission === 'granted';
  return useMemo(() => {
    const lastKnown = allowed && origin ? { latitude: origin.lat, longitude: origin.lng } : null;
    const coords = fix ?? lastKnown;
    return { coords, openWithoutFix: allowed && settled && coords === null };
  }, [fix, allowed, origin, settled]);
}
