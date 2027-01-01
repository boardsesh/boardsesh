import { useEffect, useState } from 'react';
import type { LatLng } from '@boardsesh/gym-finder';

/** A position this recent opens the map near you; older ones wait for a fresh fix. */
export const LAST_KNOWN_MAX_AGE_MS = 15 * 60_000;
/** How long the map waits for the device's last position before opening without it. */
export const LAST_KNOWN_WAIT_MS = 400;

/**
 * The device's last position, read without asking (location must already be
 * allowed). Unlike a fresh fix, which can take seconds, this answers at once.
 */
export async function readLastKnownOrigin(): Promise<LatLng | null> {
  try {
    const Location = await import('expo-location');
    const permission = await Location.getForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      return null;
    }
    const position = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS });
    return position ? { lat: position.coords.latitude, lng: position.coords.longitude } : null;
  } catch {
    return null;
  }
}

export type LastKnownOrigin = {
  origin: LatLng | null;
  /** The read answered, or `LAST_KNOWN_WAIT_MS` passed: the map may open. */
  settled: boolean;
};

const UNREAD: LastKnownOrigin = { origin: null, settled: false };

/**
 * The full-screen map opens where you are when the phone already knows
 * (QA on #8991: a country fit first, then a fly to you seconds later).
 * It reads again, unsettled until then, when `allowed` changes: pass it where
 * location can be turned on while the map is open.
 */
export function useLastKnownOrigin(allowed?: boolean): LastKnownOrigin {
  const [state, setState] = useState<LastKnownOrigin & { allowed?: boolean }>({ ...UNREAD, allowed });
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      if (live) {
        setState((current) =>
          current.settled && current.allowed === allowed ? current : { origin: null, settled: true, allowed },
        );
      }
    }, LAST_KNOWN_WAIT_MS);
    void readLastKnownOrigin().then((origin) => {
      if (live) {
        setState({ origin, settled: true, allowed });
      }
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [allowed]);
  return state.allowed === allowed ? state : UNREAD;
}
