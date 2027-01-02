// ⌖ on the picker's map card: back to the climber's own area. It moves the
// search with the camera (`showDeviceArea`), so the pins, rows and caption
// describe where the map now is, never the town or pan it left (Codex on #8996).

import { useCallback, useEffect, useRef } from 'react';
import { gymFinderLocateTapped } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import type { Coords, DeviceLocation } from '../../lib/use-device-location';

export function useGymFinderLocate({
  location,
  hasLastKnown,
  followDevice,
  showDeviceArea,
}: {
  location: Pick<DeviceLocation, 'coords' | 'permission' | 'request'>;
  /** The phone's last position is known: somewhere to go while the fix is on its way. */
  hasLastKnown: boolean;
  /** Go there, and on to the fix when it lands. */
  followDevice: () => void;
  showDeviceArea: (coords: Coords) => void;
}) {
  const { coords, permission, request } = location;
  // Without a fix ⌖ asks, when it may, and goes once one arrives.
  const pendingLocate = useRef(false);
  const locate = useCallback(() => {
    const event = gymFinderLocateTapped('gyms_map');
    track(event.name, event.properties);
    if (coords) {
      showDeviceArea(coords);
    } else if (hasLastKnown) {
      followDevice();
      void request();
    } else if (permission !== 'blocked') {
      pendingLocate.current = true;
      void request();
    }
  }, [coords, hasLastKnown, permission, request, showDeviceArea, followDevice]);
  useEffect(() => {
    if (pendingLocate.current && coords) {
      pendingLocate.current = false;
      showDeviceArea(coords);
    }
  }, [coords, showDeviceArea]);
  return locate;
}
