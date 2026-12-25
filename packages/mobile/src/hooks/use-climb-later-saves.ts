import { useCallback, useSyncExternalStore } from 'react';
import {
  climbLaterStore,
  type ClimbLaterRef,
  type ClimbLaterSave,
  type ClimbLaterStatus,
} from '@boardsesh/climb-actions';

// What the Climb later list holds. These only read the store: a screen that counts
// the saves does not load the code that writes one (`use-climb-later.ts`).

const noSubscription = () => () => {};

/**
 * One climb's save. Cheap enough for every row of a list: a map read and one
 * subscription, and the row renders again only when its own climb or the status
 * changes. `isReady` is false while the list loads, when nobody is signed in, and
 * for good on a server without Climb later.
 */
export function useClimbLaterSave(climb: ClimbLaterRef | null): {
  save: ClimbLaterSave | undefined;
  isReady: boolean;
} {
  const boardType = climb?.boardType;
  const climbUuid = climb?.climbUuid;
  const subscribe = useCallback(
    (listener: () => void) =>
      boardType && climbUuid ? climbLaterStore.subscribeToClimb({ boardType, climbUuid }, listener) : noSubscription(),
    [boardType, climbUuid],
  );
  const readSave = (): ClimbLaterSave | undefined =>
    boardType && climbUuid ? climbLaterStore.getSave({ boardType, climbUuid }) : undefined;
  const save = useSyncExternalStore(subscribe, readSave, readSave);
  const status = useSyncExternalStore(subscribe, climbLaterStore.getStatus, climbLaterStore.getStatus);
  return { save, isReady: status === 'ready' && !!boardType && !!climbUuid };
}

/**
 * Whether to show a Climb later button that has a place of its own on a bar. True
 * from the first frame, while the list still loads: a place that filled later would
 * move the buttons beside it, and a tap meanwhile saves. False for good on a server
 * without Climb later.
 */
export function useIsClimbLaterOffered(isSignedIn: boolean): boolean {
  const isSupported = useSyncExternalStore(climbLaterStore.subscribe, readIsSupported, readIsSupported);
  return isSignedIn && isSupported;
}
const readIsSupported = (): boolean => climbLaterStore.getStatus() !== 'unsupported';

/** Whether the climb is on the list. Null while there is nothing to offer: `useClimbLaterSave` is not ready. */
export function useIsSavedForLater(climb: ClimbLaterRef | null): boolean | null {
  const { save, isReady } = useClimbLaterSave(climb);
  return isReady ? save !== undefined : null;
}

/** How many climbs the list shows, the sent ones included. Zero while it loads, signed out, and on a server without Climb later. */
export function useClimbLaterCount(): number {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getCount, climbLaterStore.getCount);
}

/** How many of them the climber has sent. */
export function useClimbLaterSentCount(): number {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getSentCount, climbLaterStore.getSentCount);
}

/** The whole list, newest first, sent climbs included (`isSent`). The same array until one changes. */
export function useClimbLaterSaves(): readonly ClimbLaterSave[] {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getSaves, climbLaterStore.getSaves);
}

/** `unsupported`: the server has no Climb later yet. */
export function useClimbLaterStatus(): ClimbLaterStatus {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getStatus, climbLaterStore.getStatus);
}
