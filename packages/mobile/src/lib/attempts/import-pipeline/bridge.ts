import type { Archive } from '../archive';
import type { MatchInputReaders } from '../match-inputs';
import { tellListeners } from '../tell-listeners';
import type { backfillWallHistory } from '../wall-backfill';

/** What only the app's providers know. Matching goes without it, and is done again once it is here. */
export type PipelineBridge = {
  /** Whose values these are. Another login never matches with them. */
  archive: Archive;
  deletedTicks: ReadonlySet<string>;
  readFeedPages: MatchInputReaders['readFeedPages'];
  readSessionLogNames: MatchInputReaders['readSessionLogNames'];
  readKnownLogNames: NonNullable<MatchInputReaders['readKnownLogNames']>;
  /** The wall they are on, to ask what it showed lately. */
  wall: Parameters<typeof backfillWallHistory>[1] | null;
};

let pushed: PipelineBridge | null = null;
const listeners = new Set<() => void>();

export function pushBridge(next: PipelineBridge | null) {
  pushed = next;
  tellListeners(listeners);
}
export const bridgeFor = (archive: Archive) => (pushed?.archive === archive ? pushed : null);
export function subscribeBridge(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
