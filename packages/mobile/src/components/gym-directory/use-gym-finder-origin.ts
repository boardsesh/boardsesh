// Where the climber is, as soon as the phone can say. A fresh fix can take a
// minute indoors, so the finder starts from the phone's last position and moves
// to the fix when it lands. Without a recent one, the map still opens.

import { useMemo, useState } from 'react';
import { movedEnough } from '../../lib/coords-moved-enough';
import { useLastKnownOrigin } from '../../lib/gym-map/use-last-known-origin';
import type { Coords, DeviceLocation } from '../../lib/use-device-location';

export type GymFinderOrigin = {
  /** The fix, or the phone's last position until one arrives: what distances measure from. */
  position: Coords | null;
  /** Where to search and aim the map: `position`, held until it moves far enough to need a new read. */
  area: Coords | null;
  /** Location is allowed but nothing recent is known: open the map without waiting for the fix. */
  openWithoutFix: boolean;
};

export function useGymFinderOrigin({
  coords: fix,
  permission,
}: Pick<DeviceLocation, 'coords' | 'permission'>): GymFinderOrigin {
  // Location turned off while the finder is open takes the last position with it.
  const allowed = permission === 'granted';
  const { origin, settled } = useLastKnownOrigin(allowed);
  const position = useMemo(() => {
    const lastKnown = allowed && origin ? { latitude: origin.lat, longitude: origin.lng } : null;
    return fix ?? lastKnown;
  }, [fix, allowed, origin]);

  const [heldArea, setHeldArea] = useState(position);
  const area = position && heldArea && !movedEnough(position, heldArea) ? heldArea : position;
  if (area !== heldArea) {
    setHeldArea(area);
  }
  return { position, area, openWithoutFix: allowed && settled && position === null };
}
