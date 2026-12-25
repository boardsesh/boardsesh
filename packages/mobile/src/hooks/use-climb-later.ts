import { useCallback, useSyncExternalStore } from 'react';
import type { ClimbLaterSource } from '@boardsesh/analytics';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import {
  toggleClimbLater,
  type ClimbLaterFailure,
  type ClimbLaterTap,
  type ClimbLaterTarget,
  type OnClimbLaterFailure,
} from '../lib/climb-later/climb-later-session';

// The words every Climb later button shares, in `common` (#6002). The buttons come
// in PRs of their own: drop a key's line here once one of them reads it.
// i18n-keep common.climbLater.title
// i18n-keep common.climbLater.rail
// i18n-keep common.climbLater.saved
// i18n-keep common.climbLater.save
// i18n-keep common.climbLater.remove
// i18n-keep common.climbLater.savedTo
// i18n-keep common.climbLater.removedFrom
// i18n-keep common.climbLater.seeList
// i18n-keep common.climbLater.undo
// i18n-keep common.climbLater.hint
// i18n-keep common.climbLater.errors.failed
// i18n-keep common.climbLater.errors.full

export type { ClimbLaterFailure, ClimbLaterSource, ClimbLaterTap, ClimbLaterTarget, OnClimbLaterFailure };

export type UseClimbLaterResult = {
  /** Whether the climb is on the climber's Climb later list. False until `isReady`. */
  isSaved: boolean;
  /**
   * False while the list loads, when nobody is signed in, and for good on a
   * server without Climb later. Hide the button until it is true.
   */
  isReady: boolean;
  /** The wall angle it was saved at; null when unknown or not saved. */
  savedAngle: number | null;
  /** Whether it was saved mirrored. */
  isMirror: boolean;
  /**
   * Save the climb, or take it off. The button flips at once. Gives no haptic:
   * the button does that, as the heart's does. Null when nothing was done.
   * `onFailure` says why a button went back, sometimes long after the tap.
   */
  toggle: (source: ClimbLaterSource, onFailure?: OnClimbLaterFailure) => ClimbLaterTap | null;
};

const noSubscription = () => () => {};

/**
 * One climb's Climb later button. Cheap enough for every row of a list: a map
 * read and one subscription, and the row renders again only when its own climb
 * changes. `useClimbLaterLoader` fills the store, once, at the app's root.
 *
 * Pass the angle and mirror as they are on screen; a save keeps them. Null for
 * a surface with no climb yet.
 */
export function useClimbLater(climb: ClimbLaterTarget | null): UseClimbLaterResult {
  const boardType = climb?.boardType;
  const climbUuid = climb?.climbUuid;
  const angle = climb?.angle ?? null;
  const mirror = climb?.isMirror ?? false;

  const subscribe = useCallback(
    (listener: () => void) =>
      boardType && climbUuid ? climbLaterStore.subscribeToClimb({ boardType, climbUuid }, listener) : noSubscription(),
    [boardType, climbUuid],
  );
  const readSave = (): ClimbLaterSave | undefined =>
    boardType && climbUuid ? climbLaterStore.getSave({ boardType, climbUuid }) : undefined;
  const save = useSyncExternalStore(subscribe, readSave, readSave);
  const status = useSyncExternalStore(subscribe, climbLaterStore.getStatus, climbLaterStore.getStatus);

  const toggle = useCallback(
    (source: ClimbLaterSource, onFailure?: OnClimbLaterFailure) =>
      boardType && climbUuid
        ? toggleClimbLater({ boardType, climbUuid, angle, isMirror: mirror }, source, onFailure)
        : null,
    [boardType, climbUuid, angle, mirror],
  );

  return {
    isSaved: save !== undefined,
    isReady: status === 'ready' && !!boardType && !!climbUuid,
    savedAngle: save?.angle ?? null,
    isMirror: save?.isMirror ?? false,
    toggle,
  };
}

/**
 * How many saves the climber holds, the climbs they have sent since included.
 * Those are off the list, yet count towards the server's limit, and Clear list
 * removes them: a list that looks empty can still have something to clear. Null
 * when this phone cannot say, as on Expo web. That is not zero.
 */
export function useClimbLaterHeldCount(): number | null {
  return useSyncExternalStore(climbLaterStore.subscribe, climbLaterStore.getHeldCount, climbLaterStore.getHeldCount);
}
