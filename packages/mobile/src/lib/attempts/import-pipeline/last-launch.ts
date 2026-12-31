import type { Archive } from '../archive';
import type { StoredRun } from './journal';
import { idsToSort } from './state';

export type ReadyImport = { id: string; videoIds: readonly string[] };
type LastLaunch = {
  archive: Archive;
  stopped: string | null | undefined;
  ready: ReadyImport | null;
  isSettled: boolean;
};

/** What the journal of this account said about the last launch. Of another account it says nothing. */
export function createLastLaunch() {
  let left: LastLaunch | null = null;
  const mine = () => (left?.archive.current() ? left : null);
  return {
    read(archive: Archive, stored: StoredRun | null) {
      const isStopped = stored?.phase === 'stopped' || stored?.hasStoppedCheck;
      // The journal includes videos the climber labelled by hand, even if nothing can be undone.
      const ready = stored?.phase === 'ready' ? { id: stored.id, videoIds: idsToSort(stored) } : null;
      left = { archive, stopped: isStopped && stored ? stored.id : null, ready, isSettled: false };
    },
    /** Its run is back, or there is none to bring back. Also when the journal could not be read. */
    settle(archive: Archive) {
      left =
        left?.archive === archive
          ? { ...left, isSettled: true }
          : { archive, stopped: undefined, ready: null, isSettled: true };
    },
    /** The run that the climber stopped, which is not taken up. Undefined until the journal was read. */
    stopped: () => mine()?.stopped,
    ready: () => mine()?.ready ?? null,
    isSettled: () => mine()?.isSettled ?? false,
  };
}
