import { useSyncExternalStore } from 'react';
import { climbLaterStore, type ClimbLaterSave, type ClimbLaterStatus } from '@boardsesh/climb-actions';

// What the Climb later list holds. These only read the store: a screen that counts
// the saves does not load the code that writes one (`use-climb-later.ts`).

/**
 * How many saves the climber holds, the climbs they have sent since included.
 * Those are off the list, yet count towards the server's limit, and Clear list
 * removes them: a list that looks empty can still have something to clear. Null
 * when this phone cannot say, as on Expo web. That is not zero.
 */
export function useClimbLaterHeldCount(): number | null {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getHeldCount, climbLaterStore.getHeldCount);
}

/** How many climbs the list shows. Zero while it loads, signed out, and on a server without Climb later. */
export function useClimbLaterCount(): number {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getCount, climbLaterStore.getCount);
}

/** The open saves, newest first. The same array until one changes. */
export function useClimbLaterSaves(): readonly ClimbLaterSave[] {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getSaves, climbLaterStore.getSaves);
}

/** `unsupported`: the server has no Climb later yet. */
export function useClimbLaterStatus(): ClimbLaterStatus {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getStatus, climbLaterStore.getStatus);
}
