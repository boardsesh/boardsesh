// The switch that can still be taken back: what the Undo bar (ArrivalUndoBar.tsx)
// shows, and where Undo goes back to. Memory only, and never in an event.

import { useSyncExternalStore } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ArrivalEvidenceKind } from './arrival-decision';
import type { ArrivalPlace } from './arrival-place';

export type ArrivalSwitch = {
  userId: string;
  board: UserBoard;
  /** The board they were on, at the angle it had. */
  previous: UserBoard;
  /** A switch had put them on that one too. */
  wasPreviousBound: boolean;
  place: ArrivalPlace;
  evidence: ArrivalEvidenceKind;
  /** The app did it by itself. False for a tap on the card. */
  isAutomatic: boolean;
};

export type ArrivalUndoOffer = ArrivalSwitch & { nonce: number };

let offer: ArrivalUndoOffer | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

function set(next: ArrivalUndoOffer | null): void {
  if (next !== offer) {
    offer = next;
    listeners.forEach((listener) => listener());
  }
}

export function offerArrivalUndo(made: ArrivalSwitch): void {
  nonce += 1;
  set({ ...made, nonce });
}

export const clearArrivalUndo = (): void => set(null);

export const getArrivalUndo = (): ArrivalUndoOffer | null => offer;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useArrivalUndo = (): ArrivalUndoOffer | null =>
  useSyncExternalStore(subscribe, getArrivalUndo, getArrivalUndo);
