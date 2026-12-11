import { useSyncExternalStore } from 'react';
import { drivingAtPick, getDriveMode, subscribeDriveMode } from './drive-mode-store';
import {
  getBoardDrivingIntent,
  subscribeBoardDrivingIntent,
  type BoardDrivingPickWindow,
} from '../../lib/ble/board-driving-intent-store';

function subscribeDrivingWall(listener: () => void): () => void {
  const unsubscribeLegacy = subscribeDriveMode(listener);
  const unsubscribeBoard = subscribeBoardDrivingIntent(listener);
  return () => {
    unsubscribeLegacy();
    unsubscribeBoard();
  };
}

function readDrivingWall(): boolean {
  const window = getBoardDrivingIntent();
  if (window !== null) {
    return window !== false && window.phase === 'live';
  }
  return getDriveMode()?.phase === 'live';
}

export function useDrivingWallPickWindow(): BoardDrivingPickWindow | false | null {
  return useSyncExternalStore(subscribeBoardDrivingIntent, getBoardDrivingIntent, getBoardDrivingIntent);
}

/** Capture once at the pick, before asynchronous availability work can outlive this manual drive. */
export const captureDrivingWallPickWindow = getBoardDrivingIntent;

export function drivingWallAtPick(rendered: boolean, window: BoardDrivingPickWindow | false | null): boolean {
  const current = getBoardDrivingIntent();
  if (window === null) {
    return current === null && drivingAtPick(rendered);
  }
  if (!rendered || window === false || window.phase !== 'live') {
    return false;
  }
  if (current === null || current === false || current.phase !== 'live') {
    return false;
  }
  return current.lease === window.lease;
}

/**
 * Whether a change of climb lights the wall right now: only while this phone
 * drives it (#7113), from a swipe on the wall button, Put on board or Light
 * automatically (`alwaysDrive`), in a crew too. Outside a drive every change of
 * climb is a preview, and a press on the frosted button ends the drive, so a
 * stop needs no rule of its own. The MiniPlayer's ⏮ and ⏭ and the unlit pane
 * read it.
 */
export function useDrivingWall(): boolean {
  return useSyncExternalStore(subscribeDrivingWall, readDrivingWall, readDrivingWall);
}

/**
 * A live drive on this phone's link, read at the tap (#7113): the same rule as
 * `useDrivingWall`, for the list taps (`usePlaylistActivation`, a board-history
 * row, a row with nothing to draw) that read it at the tap so their handlers
 * keep one identity. A keep-lighting window past its end is not one, even
 * before the watcher has ended it (#7038).
 */
export function isDrivingWall(): boolean {
  const window = captureDrivingWallPickWindow();
  if (window === null) {
    return drivingAtPick(getDriveMode()?.phase === 'live');
  }
  return drivingWallAtPick(true, window);
}
