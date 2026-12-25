import { act } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import type { ClimbLaterTarget, OnClimbLaterFailure, UseClimbLaterResult } from '../../../hooks/use-climb-later';

type Tap = { climb: ClimbLaterTarget; source: string; action: 'added' | 'removed'; fail: OnClimbLaterFailure };

/** Climb later as the player's tests see it: what is saved, and every tap. Off until a test turns it on. */
export const saves = {
  isReady: false,
  uuids: new Set<string>(),
  taps: [] as Tap[],
  /** What the button was asked for last. Null where there is no climb to save. */
  asked: null as ClimbLaterTarget | null,
  listOpened: 0,
};
const listeners = new Set<() => void>();
const flip = (uuid: string) => {
  if (!saves.uuids.delete(uuid)) {
    saves.uuids.add(uuid);
  }
  listeners.forEach((listener) => listener());
};
export function resetSaves() {
  Object.assign(saves, { isReady: true, uuids: new Set(), taps: [], asked: null, listOpened: 0 });
}
/** The newest tap turns out not to have been written, and the button goes back, as the real one does. */
export const lose = (reason: 'full' | 'failed') =>
  act(() => {
    const tap = saves.taps.at(-1);
    if (tap) {
      flip(tap.climb.climbUuid);
      tap.fail(reason);
    }
  });

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function useClimbLater(climb: ClimbLaterTarget | null): UseClimbLaterResult {
  saves.asked = climb;
  const isSaved = useSyncExternalStore(listen, () => climb !== null && saves.uuids.has(climb.climbUuid));
  return {
    isSaved,
    isReady: saves.isReady && climb !== null,
    savedAngle: null,
    isMirror: false,
    toggle: (source, onFailure = () => {}) => {
      if (climb === null) {
        return null;
      }
      const action = saves.uuids.has(climb.climbUuid) ? 'removed' : 'added';
      saves.taps.push({ climb, source, action, fail: onFailure });
      flip(climb.climbUuid);
      return { action, saved: Promise.resolve(true) };
    },
  };
}

export const climbLater = { useClimbLater };
const openList = () => void (saves.listOpened += 1);
export const list = { useOpenClimbLaterList: () => openList };
