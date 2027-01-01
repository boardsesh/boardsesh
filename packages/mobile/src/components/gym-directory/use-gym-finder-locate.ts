// ⌖ on the picker's map card: back to the climber's own area. It moves the
// search with the camera (`showDeviceArea`), so the pins, rows and caption
// describe where the map now is, never the town or pan it left (Codex on #8996).

import { useCallback, useEffect, useRef } from 'react';
import { gymFinderLocateTapped } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import type { Coords, DeviceLocation } from '../../lib/use-device-location';

export function useGymFinderLocate({
  location,
  lastKnown,
  viewCenter,
  showDeviceArea,
}: {
  location: Pick<DeviceLocation, 'coords' | 'permission' | 'request'>;
  /** Where the phone last was, to show while the fix is on its way. */
  lastKnown: Coords | null;
  viewCenter: Coords | null;
  showDeviceArea: (coords: Coords) => void;
}) {
  const { coords, permission, request } = location;
  // Without a fix ⌖ asks, when it may, and goes once one arrives.
  const pendingLocate = useRef(false);
  // The stand-in ⌖ went to meanwhile: the fix takes over only while it is still the view.
  const standIn = useRef<Coords | null>(null);
  const locate = useCallback(() => {
    const event = gymFinderLocateTapped('gyms_map');
    track(event.name, event.properties);
    if (coords) {
      showDeviceArea(coords);
    } else if (permission !== 'blocked') {
      pendingLocate.current = true;
      standIn.current = lastKnown;
      if (lastKnown) {
        showDeviceArea(lastKnown);
      }
      void request();
    }
  }, [coords, lastKnown, permission, request, showDeviceArea]);
  useEffect(() => {
    if (pendingLocate.current && coords) {
      pendingLocate.current = false;
      if (standIn.current === null || standIn.current === viewCenter) {
        showDeviceArea(coords);
      }
    }
  }, [coords, viewCenter, showDeviceArea]);
  return locate;
}
