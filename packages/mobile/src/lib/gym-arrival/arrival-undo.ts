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
  /** Called once the switch stands: the offer is over, and Undo was not what ended it. */
  onKept?: () => void;
};

export type ArrivalUndoOffer = ArrivalSwitch & { nonce: number; offeredAtMs: number };

/**
 * In real time. The bar's own time stands still while the player covers it, and a
 * switch from a while back is not news any more once that closes.
 */
export const ARRIVAL_UNDO_MAX_MS = 2 * 60 * 1000;

let offer: ArrivalUndoOffer | null = null;
let nonce = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: ArrivalUndoOffer | null): void {
  if (next !== offer) {
    offer = next;
    listeners.forEach((listener) => listener());
  }
}

export function offerArrivalUndo(made: ArrivalSwitch): void {
  clearArrivalUndo();
  nonce += 1;
  set({ ...made, nonce, offeredAtMs: Date.now() });
  expiry = setTimeout(clearArrivalUndo, ARRIVAL_UNDO_MAX_MS);
}

function end(): ArrivalUndoOffer | null {
  const ended = offer;
  clearTimeout(expiry);
  set(null);
  return ended;
}

/** The switch stands: time is up, or the climber went on. */
export function clearArrivalUndo(): void {
  end()?.onKept?.();
}

/** Ends the offer without the switch counting as kept: for Undo, and for a runtime that goes away. */
export function takeArrivalUndo(): ArrivalUndoOffer | null {
  const isStillOffered = getArrivalUndo() !== null;
  const ended = end();
  return isStillOffered ? ended : null;
}

/** Null too for one past its time: a phone that was asleep runs the timer late. */
export const getArrivalUndo = (): ArrivalUndoOffer | null =>
  offer !== null && Date.now() - offer.offeredAtMs < ARRIVAL_UNDO_MAX_MS ? offer : null;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useArrivalUndo = (): ArrivalUndoOffer | null =>
  useSyncExternalStore(subscribe, getArrivalUndo, getArrivalUndo);
