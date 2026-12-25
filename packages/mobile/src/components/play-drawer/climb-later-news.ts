import { useSyncExternalStore } from 'react';
import type { ClimbLaterLoss } from '../../hooks/use-climb-later-loss-words';

/** What the last Climb later tap came to. */
export type ClimbLaterNews = 'saved' | 'removed' | ClimbLaterLoss;

/** About this climb and no other, whatever the player shows by the time there is something to say. */
export type ClimbLaterNewsEntry = { climbKey: string; news: ClimbLaterNews };

/**
 * One player's last word on Climb later. A store of its own rather than state in
 * the player: the top bar's line is the only thing that draws it, so a save never
 * renders the board.
 */
export type ClimbLaterNewsStore = {
  get: () => ClimbLaterNewsEntry | null;
  show: (climbKey: string, news: ClimbLaterNews) => void;
  clear: () => void;
  /**
   * Whether the top bar has room for the line now. False until it says so, and
   * again once it is gone: a reason nobody could read there is told another way.
   */
  hasRoom: () => boolean;
  setRoom: (hasRoom: boolean) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createClimbLaterNews(): ClimbLaterNewsStore {
  let current: ClimbLaterNewsEntry | null = null;
  let isRoomFree = false;
  const listeners = new Set<() => void>();
  const set = (next: ClimbLaterNewsEntry | null) => {
    if (current === next) {
      return;
    }
    current = next;
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    get: () => current,
    // A new object each time, so the same words twice stay up as long as once.
    show: (climbKey, news) => set({ climbKey, news }),
    clear: () => set(null),
    hasRoom: () => isRoomFree,
    setRoom: (hasRoom) => {
      isRoomFree = hasRoom;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useClimbLaterNews(store: ClimbLaterNewsStore): ClimbLaterNewsEntry | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
