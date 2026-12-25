import { act } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import type { ClimbLaterTarget, OnClimbLaterFailure, UseClimbLaterResult } from '../../../hooks/use-climb-later';
import type { VideoToWatch } from '../open-video';

type Tap = { climb: ClimbLaterTarget; source: string; action: 'added' | 'removed'; fail: OnClimbLaterFailure };

/** Climb later as the player's tests see it: what is saved, and every tap. Off until a test turns it on. */
export const saves = {
  isReady: false,
  uuids: new Set<string>(),
  taps: [] as Tap[],
  /** What the button was asked for last. Null where there is no climb to save. */
  asked: null as ClimbLaterTarget | null,
  /** How often a page read whether its climb is saved. */
  reads: 0,
  listOpened: 0,
  /** The way out of the climb's player that See list was given. */
  leaveClimb: undefined as VideoToWatch['leaveClimb'],
};
const listeners = new Set<() => void>();
const flip = (uuid: string) => {
  if (!saves.uuids.delete(uuid)) {
    saves.uuids.add(uuid);
  }
  listeners.forEach((listener) => listener());
};
export function resetSaves() {
  Object.assign(saves, {
    isReady: true,
    uuids: new Set(),
    taps: [],
    asked: null,
    reads: 0,
    listOpened: 0,
    leaveClimb: undefined,
  });
}
/** A tap, the newest unless told, turns out not to have been written, and its button goes back, as the real one does. */
export const lose = (reason: 'full' | 'failed', which = -1) =>
  act(() => {
    const tap = saves.taps.at(which);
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
  saves.reads += 1;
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
export const status = { useClimbLaterStatus: () => (saves.isReady ? 'ready' : 'loading') };
const openList = () => void (saves.listOpened += 1);
export const list = {
  useOpenClimbLaterList: (_dismiss: unknown, leaveClimb: VideoToWatch['leaveClimb']) => {
    saves.leaveClimb = leaveClimb;
    return openList;
  },
};
