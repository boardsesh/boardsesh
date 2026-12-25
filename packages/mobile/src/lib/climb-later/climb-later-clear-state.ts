import { useSyncExternalStore } from 'react';

/**
 * Where Clear list stands, for the account signed in.
 *
 * - `running`: from the confirm to the last answer. Undo does nothing meanwhile.
 * - `unfinished`: it ran and could not make sure that nothing comes back. The
 *   list keeps its ⋯, also with nothing on it, so it can be cleared again.
 */
export type ClimbLaterClearState = 'idle' | 'running' | 'unfinished';

let clearState: ClimbLaterClearState = 'idle';
const listeners = new Set<() => void>();

export const getClimbLaterClearState = (): ClimbLaterClearState => clearState;

export function setClimbLaterClearState(next: ClimbLaterClearState): void {
  clearState = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useClimbLaterClearState(): ClimbLaterClearState {
  return useSyncExternalStore(subscribe, getClimbLaterClearState, getClimbLaterClearState);
}
